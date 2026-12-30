import * as SecureStore from 'expo-secure-store';

const KEYS = { server: 'tiktweak_server', username: 'tiktweak_username', token: 'tiktweak_token' };

export async function saveCredentials(server, username, token) {
  await SecureStore.setItemAsync(KEYS.server, server);
  await SecureStore.setItemAsync(KEYS.username, username);
  await SecureStore.setItemAsync(KEYS.token, token);
}

export async function loadCredentials() {
  const server = await SecureStore.getItemAsync(KEYS.server);
  const username = await SecureStore.getItemAsync(KEYS.username);
  const token = await SecureStore.getItemAsync(KEYS.token);
  if (server && username && token) return { server, username, token };
  return null;
}

export async function clearCredentials() {
  await SecureStore.deleteItemAsync(KEYS.server);
  await SecureStore.deleteItemAsync(KEYS.username);
  await SecureStore.deleteItemAsync(KEYS.token);
}
