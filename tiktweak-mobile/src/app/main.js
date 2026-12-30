import { useEffect, useRef, useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, FlatList, StyleSheet, Switch } from 'react-native';
import Slider from '@react-native-community/slider';
import { useLocalSearchParams, router } from 'expo-router';
import YoutubePlayer from 'react-native-youtube-iframe';
import { colors } from '../lib/theme';
import { useStore, useDispatch } from '../lib/store';
import { connect, disconnect, send, setDispatch, setOnSkip, skipTTS, startBridge, stopBridge } from '../lib/connection';
import { clearCredentials } from '../lib/auth';

export default function MainScreen() {
  const { server, username, token } = useLocalSearchParams();
  const store = useStore();
  const dispatch = useDispatch();
  const playerRef = useRef(null);
  const [tab, setTab] = useState('music');
  const [playerReady, setPlayerReady] = useState(false);
  const [bridgeRunning, setBridgeRunning] = useState(false);
  const [bridgeLoading, setBridgeLoading] = useState(false);

  useEffect(() => {
    setDispatch(dispatch);
    setOnSkip(() => dispatch({ type: 'PLAY_NEXT' }));
    connect(server, username, token);
    return () => disconnect();
  }, [server, username, token, dispatch]);

  const onPlayerEnd = useCallback(() => {
    dispatch({ type: 'PLAY_NEXT' });
  }, [dispatch]);

  const onPlayerError = useCallback(() => {
    dispatch({ type: 'PLAY_NEXT' });
  }, [dispatch]);

  const handleSkip = () => {
    send({ type: 'musicSkip' });
    dispatch({ type: 'PLAY_NEXT' });
  };

  const handleVolume = (val) => {
    dispatch({ type: 'SET_VOLUME', value: Math.round(val) });
    send({ type: 'musicVolume', volume: Math.round(val) });
  };

  const handleStartBridge = async () => {
    setBridgeLoading(true);
    try {
      const res = await startBridge(username);
      if (res.ok) setBridgeRunning(true);
    } catch {}
    setBridgeLoading(false);
  };

  const handleStopBridge = async () => {
    setBridgeLoading(true);
    try {
      await stopBridge();
      setBridgeRunning(false);
    } catch {}
    setBridgeLoading(false);
  };

  const handleDisconnect = async () => {
    disconnect();
    await clearCredentials();
    router.replace('/');
  };

  const np = store.nowPlaying;

  return (
    <View style={s.container}>
      {/* Header */}
      <View style={s.header}>
        <Text style={s.logo}>TikTweak</Text>
        <View style={s.headerRight}>
          <View style={[s.dot, store.connected ? s.dotOn : s.dotOff]} />
          <TouchableOpacity onPress={handleDisconnect}>
            <Text style={s.disconnect}>Disconnect</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Bridge Control */}
      <View style={s.bridgeRow}>
        <Text style={s.bridgeLabel}>Bridge</Text>
        {bridgeRunning ? (
          <TouchableOpacity style={s.bridgeStop} onPress={handleStopBridge} disabled={bridgeLoading}>
            <Text style={s.bridgeStopText}>{bridgeLoading ? '...' : 'Stop'}</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={s.bridgeStart} onPress={handleStartBridge} disabled={bridgeLoading}>
            <Text style={s.bridgeStartText}>{bridgeLoading ? 'Connecting...' : 'Start Bridge'}</Text>
          </TouchableOpacity>
        )}
        <Text style={[s.bridgeStatus, bridgeRunning ? s.bridgeStatusOn : null]}>
          {bridgeRunning ? 'Running' : 'Stopped'}
        </Text>
      </View>

      {/* Hidden YouTube Player */}
      {np && (
        <View style={s.ytHidden}>
          <YoutubePlayer
            ref={playerRef}
            height={1}
            width={1}
            play={true}
            videoId={np.videoId}
            volume={store.volume}
            onChangeState={(state) => {
              if (state === 'ended') onPlayerEnd();
            }}
            onError={onPlayerError}
            onReady={() => setPlayerReady(true)}
            initialPlayerParams={{ preventFullScreen: true }}
          />
        </View>
      )}

      {/* Now Playing */}
      <View style={s.nowPlaying}>
        <Text style={s.npLabel}>NOW PLAYING</Text>
        {np ? (
          <>
            <Text style={s.npTitle} numberOfLines={1}>{np.title || '—'}</Text>
            <Text style={s.npMeta} numberOfLines={1}>{np.channel || ''}</Text>
            <Text style={s.npRequester}>requested by {np.nickname || '—'}</Text>
          </>
        ) : (
          <Text style={s.npEmpty}>Waiting for song requests...</Text>
        )}
      </View>

      {/* Controls */}
      <View style={s.controls}>
        <TouchableOpacity style={s.skipBtn} onPress={handleSkip}>
          <Text style={s.skipText}>Skip</Text>
        </TouchableOpacity>
        <View style={s.volumeWrap}>
          <Slider
            style={s.slider}
            minimumValue={0}
            maximumValue={100}
            value={store.volume}
            onSlidingComplete={handleVolume}
            minimumTrackTintColor={colors.neon}
            maximumTrackTintColor={colors.border}
            thumbTintColor={colors.neonBright}
          />
          <Text style={s.volLabel}>{store.volume}%</Text>
        </View>
      </View>

      {/* TTS Toggle */}
      <View style={s.ttsRow}>
        <Text style={s.ttsLabel}>TTS</Text>
        <Switch
          value={store.ttsEnabled}
          onValueChange={(v) => {
            dispatch({ type: 'SET_TTS', value: v });
            send({ type: 'ttsControl', enabled: v });
          }}
          trackColor={{ false: colors.border, true: colors.neonDim }}
          thumbColor={store.ttsEnabled ? colors.neon : colors.dim}
        />
        <Text style={s.ttsStatus}>{store.ttsReady ? 'Ready' : '—'}</Text>
        <TouchableOpacity onPress={skipTTS} style={s.ttsSkipBtn}>
          <Text style={s.ttsSkipText}>Skip TTS</Text>
        </TouchableOpacity>
      </View>

      {/* Tabs */}
      <View style={s.tabs}>
        <TouchableOpacity style={[s.tab, tab === 'music' && s.tabActive]} onPress={() => setTab('music')}>
          <Text style={[s.tabText, tab === 'music' && s.tabTextActive]}>Queue</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.tab, tab === 'chat' && s.tabActive]} onPress={() => setTab('chat')}>
          <Text style={[s.tabText, tab === 'chat' && s.tabTextActive]}>Chat</Text>
        </TouchableOpacity>
      </View>

      {/* Content */}
      {tab === 'music' ? (
        <FlatList
          style={s.list}
          data={store.queue}
          keyExtractor={(item, i) => item.videoId + i}
          ListEmptyComponent={<Text style={s.empty}>Queue is empty</Text>}
          renderItem={({ item }) => (
            <View style={s.queueItem}>
              <Text style={s.qiTitle} numberOfLines={1}>{item.title}</Text>
              <Text style={s.qiMeta}>{item.channel} — {item.nickname}</Text>
            </View>
          )}
        />
      ) : (
        <FlatList
          style={s.list}
          data={store.chat}
          keyExtractor={(item) => String(item.id)}
          ListEmptyComponent={<Text style={s.empty}>No messages yet</Text>}
          inverted={false}
          renderItem={({ item }) => (
            <View style={s.chatMsg}>
              <Text style={item.bot ? s.chatBot : s.chatName}>{item.name}</Text>
              <Text style={s.chatText}> {item.text}</Text>
            </View>
          )}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, paddingTop: 56, borderBottomWidth: 1, borderBottomColor: colors.border },
  logo: { fontSize: 20, fontWeight: '900', color: colors.neon },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotOn: { backgroundColor: colors.green },
  dotOff: { backgroundColor: colors.red },

  bridgeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  bridgeLabel: { fontSize: 14, color: colors.text, fontWeight: '600' },
  bridgeStart: { backgroundColor: colors.neon, borderRadius: 6, paddingVertical: 6, paddingHorizontal: 14 },
  bridgeStartText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  bridgeStop: { borderWidth: 1, borderColor: colors.red, borderRadius: 6, paddingVertical: 6, paddingHorizontal: 14 },
  bridgeStopText: { color: colors.red, fontWeight: '600', fontSize: 13 },
  bridgeStatus: { fontSize: 12, color: colors.dim, flex: 1, textAlign: 'right' },
  bridgeStatusOn: { color: colors.green },
  disconnect: { color: colors.dim, fontSize: 13 },

  ytHidden: { position: 'absolute', top: -9999, width: 1, height: 1, opacity: 0 },

  nowPlaying: { padding: 20, borderBottomWidth: 1, borderBottomColor: colors.border },
  npLabel: { fontSize: 11, letterSpacing: 2, color: colors.accent, marginBottom: 6 },
  npTitle: { fontSize: 20, fontWeight: '700', color: '#fff' },
  npMeta: { fontSize: 14, color: colors.dim, marginTop: 2 },
  npRequester: { fontSize: 13, color: colors.green, marginTop: 4 },
  npEmpty: { fontSize: 14, color: colors.dim, fontStyle: 'italic' },

  controls: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  skipBtn: { borderWidth: 1, borderColor: colors.accent, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 20 },
  skipText: { color: colors.accent, fontWeight: '600', fontSize: 14 },
  volumeWrap: { flex: 1 },
  slider: { width: '100%', height: 32 },
  volLabel: { fontSize: 11, color: colors.dim, textAlign: 'center' },

  ttsRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  ttsLabel: { fontSize: 14, color: colors.text, fontWeight: '600' },
  ttsStatus: { fontSize: 12, color: colors.dim, flex: 1 },
  ttsSkipBtn: { borderWidth: 1, borderColor: colors.border, borderRadius: 6, paddingVertical: 4, paddingHorizontal: 10 },
  ttsSkipText: { fontSize: 12, color: colors.dim },

  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.border },
  tab: { flex: 1, paddingVertical: 10, alignItems: 'center' },
  tabActive: { borderBottomWidth: 2, borderBottomColor: colors.neon },
  tabText: { fontSize: 14, color: colors.dim, fontWeight: '600' },
  tabTextActive: { color: colors.neon },

  list: { flex: 1, paddingHorizontal: 16 },
  empty: { color: colors.dim, fontStyle: 'italic', textAlign: 'center', marginTop: 24 },
  queueItem: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: 'rgba(42,26,62,0.3)' },
  qiTitle: { fontSize: 15, color: '#fff' },
  qiMeta: { fontSize: 12, color: colors.dim, marginTop: 2 },

  chatMsg: { flexDirection: 'row', flexWrap: 'wrap', paddingVertical: 3 },
  chatName: { color: colors.neon, fontWeight: '600', fontSize: 14 },
  chatBot: { color: colors.gold, fontWeight: '600', fontSize: 14 },
  chatText: { color: colors.text, fontSize: 14 },
});
