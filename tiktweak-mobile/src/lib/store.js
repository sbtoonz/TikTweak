import { createContext, useContext, useReducer, useCallback } from 'react';

const initial = {
  connected: false,
  nowPlaying: null,
  queue: [],
  chat: [],
  ttsEnabled: false,
  ttsReady: false,
  volume: 50,
};

function reducer(state, action) {
  switch (action.type) {
    case 'SET_CONNECTED':
      return { ...state, connected: action.value };
    case 'YT_PLAY': {
      if (state.nowPlaying) {
        return { ...state, queue: [...state.queue, action.track] };
      }
      return { ...state, nowPlaying: action.track };
    }
    case 'PLAY_NEXT': {
      const [next, ...rest] = state.queue;
      return { ...state, nowPlaying: next || null, queue: rest };
    }
    case 'MUSIC_SKIP':
      return state;
    case 'SET_VOLUME':
      return { ...state, volume: action.value };
    case 'CHAT_MSG':
      return { ...state, chat: [...state.chat.slice(-99), action.msg] };
    case 'TTS_STATUS':
      return { ...state, ttsReady: action.ready };
    case 'SET_TTS':
      return { ...state, ttsEnabled: action.value };
    case 'CLEAR':
      return initial;
    default:
      return state;
  }
}

const StoreCtx = createContext(null);
const DispatchCtx = createContext(null);

export function StoreProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initial);
  return (
    <StoreCtx.Provider value={state}>
      <DispatchCtx.Provider value={dispatch}>
        {children}
      </DispatchCtx.Provider>
    </StoreCtx.Provider>
  );
}

export const useStore = () => useContext(StoreCtx);
export const useDispatch = () => useContext(DispatchCtx);
