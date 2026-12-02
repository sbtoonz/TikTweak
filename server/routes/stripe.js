const express = require('express');
const { db, queries } = require('../db/schema');

const router = express.Router();

let stripe;
function getStripe() {
  if (!stripe) stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
  return stripe;
}

router.post('/create-checkout', express.json(), (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Login first' });

  const { interval } = req.body; // 'monthly' or 'yearly'
  const priceId = interval === 'yearly'
    ? process.env.STRIPE_PRICE_YEARLY
    : process.env.STRIPE_PRICE_MONTHLY;

  const user = queries.getUserById.get(req.session.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const sub = queries.getActiveSub.get(user.id);
  if (sub && sub.plan === 'pro') {
    return res.json({ url: '/dashboard?already_pro=1' });
  }

  getStripe().checkout.sessions.create({
    mode: 'subscription',
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${process.env.BASE_URL}/dashboard?upgraded=1`,
    cancel_url: `${process.env.BASE_URL}/dashboard?canceled=1`,
    client_reference_id: String(user.id),
    metadata: { tiktweak_user_id: String(user.id) },
  }).then(session => {
    res.json({ url: session.url });
  }).catch(err => {
    console.error('[STRIPE] Checkout error:', err.message);
    res.status(500).json({ error: 'Payment setup failed' });
  });
});

// Raw body needed for webhook signature verification
router.post('/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;
  try {
    event = getStripe().webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('[STRIPE] Webhook sig failed:', err.message);
    return res.status(400).send('Invalid signature');
  }

  const data = event.data.object;

  switch (event.type) {
    case 'checkout.session.completed': {
      const userId = parseInt(data.client_reference_id || data.metadata?.tiktweak_user_id);
      if (!userId) break;
      db.prepare(`
        INSERT INTO subscriptions (user_id, plan, status, stripe_customer_id, stripe_subscription_id, current_period_start)
        VALUES (?, 'pro', 'active', ?, ?, datetime('now'))
        ON CONFLICT(stripe_subscription_id) DO UPDATE SET
          status = 'active', updated_at = datetime('now')
      `).run(userId, data.customer, data.subscription);
      console.log(`[STRIPE] User ${userId} upgraded to pro`);
      break;
    }

    case 'customer.subscription.updated': {
      const status = data.cancel_at_period_end ? 'canceled' : data.status === 'active' ? 'active' : 'past_due';
      db.prepare(`
        UPDATE subscriptions SET status = ?, current_period_end = ?, updated_at = datetime('now')
        WHERE stripe_subscription_id = ?
      `).run(status, data.current_period_end ? new Date(data.current_period_end * 1000).toISOString() : null, data.id);
      break;
    }

    case 'customer.subscription.deleted': {
      db.prepare(`
        UPDATE subscriptions SET status = 'canceled', plan = 'free', updated_at = datetime('now')
        WHERE stripe_subscription_id = ?
      `).run(data.id);
      console.log(`[STRIPE] Subscription ${data.id} canceled`);
      break;
    }
  }

  res.json({ received: true });
});

// Self-service cancellation
router.post('/cancel', express.json(), (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Login first' });

  const sub = queries.getActiveSub.get(req.session.userId);
  if (!sub?.stripe_subscription_id) {
    return res.status(400).json({ error: 'No active subscription' });
  }

  getStripe().subscriptions.update(sub.stripe_subscription_id, {
    cancel_at_period_end: true,
  }).then(() => {
    res.json({ ok: true, message: 'Subscription will cancel at period end' });
  }).catch(err => {
    console.error('[STRIPE] Cancel error:', err.message);
    res.status(500).json({ error: 'Cancellation failed' });
  });
});

module.exports = router;
