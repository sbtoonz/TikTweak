import { useState, useEffect } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { colors } from '../lib/theme';
import { loadCredentials, saveCredentials } from '../lib/auth';

function guessServerUrl() {
  // In dev, Expo's debuggerHost is "192.168.x.x:8081" — same machine runs TikTweak on :3000
  const debugHost = Constants.expoConfig?.hostUri || Constants.manifest2?.extra?.expoGo?.debuggerHost || '';
  const ip = debugHost.split(':')[0];
  if (ip && ip !== 'localhost' && ip !== '127.0.0.1') return `http://${ip}:3000`;
  return 'http://localhost:3000';
}

export default function LoginScreen() {
  const [server, setServer] = useState(guessServerUrl);
  const [username, setUsername] = useState('');
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadCredentials().then((creds) => {
      if (creds) {
        setServer(creds.server);
        setUsername(creds.username);
        setToken(creds.token);
      }
      setLoading(false);
    });
  }, []);

  const handleConnect = async () => {
    if (!server.trim() || !username.trim() || !token.trim()) return;
    await saveCredentials(server.trim(), username.trim(), token.trim());
    router.replace({
      pathname: '/main',
      params: { server: server.trim(), username: username.trim(), token: token.trim() },
    });
  };

  if (loading) return <View style={s.container}><Text style={s.logo}>TikTweak</Text></View>;

  return (
    <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Text style={s.logo}>TikTweak</Text>
      <Text style={s.sub}>Connect to your TikTweak server</Text>

      <View style={s.form}>
        <Text style={s.label}>Server URL</Text>
        <TextInput
          style={s.input}
          value={server}
          onChangeText={setServer}
          placeholder="http://192.168.1.100:3000"
          placeholderTextColor={colors.dim}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />

        <Text style={s.label}>TikTok Username</Text>
        <TextInput
          style={s.input}
          value={username}
          onChangeText={setUsername}
          placeholder="your_tiktok_username"
          placeholderTextColor={colors.dim}
          autoCapitalize="none"
          autoCorrect={false}
        />

        <Text style={s.label}>Widget Token</Text>
        <TextInput
          style={s.input}
          value={token}
          onChangeText={setToken}
          placeholder="From your dashboard"
          placeholderTextColor={colors.dim}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />

        <TouchableOpacity style={s.btn} onPress={handleConnect} activeOpacity={0.8}>
          <Text style={s.btnText}>Connect</Text>
        </TouchableOpacity>
      </View>

      <Text style={s.hint}>Find your widget token on the TikTweak dashboard under your profile.</Text>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: 24 },
  logo: { fontSize: 36, fontWeight: '900', color: colors.neon, letterSpacing: 2, marginBottom: 4 },
  sub: { fontSize: 14, color: colors.dim, marginBottom: 32 },
  form: { width: '100%', maxWidth: 400 },
  label: { fontSize: 13, color: colors.dim, marginBottom: 4, marginTop: 12 },
  input: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 12, color: colors.text, fontSize: 16 },
  btn: { marginTop: 24, backgroundColor: colors.neon, borderRadius: 8, padding: 14, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700', letterSpacing: 1 },
  hint: { marginTop: 24, fontSize: 12, color: colors.dim, textAlign: 'center', paddingHorizontal: 20 },
});
