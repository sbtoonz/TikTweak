const hits = new Map();

setInterval(() => hits.clear(), 60_000);

function rateLimit(maxPerMinute) {
  return (req, res, next) => {
    const key = req.ip + ':' + req.path;
    const count = (hits.get(key) || 0) + 1;
    hits.set(key, count);
    if (count > maxPerMinute) {
      return res.status(429).json({ error: 'Too many requests' });
    }
    next();
  };
}

module.exports = rateLimit;
