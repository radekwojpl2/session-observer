// What linked tabs send each other, over a BroadcastChannel.
interface LinkedWindow {
  x: number;
  y: number;
  width: number;
  height: number;
  shown: boolean;
}

interface LinkedPeer {
  seen: number;
  window: LinkedWindow | null;
  follows: boolean;
  session: string | null;
}

type LinkedTurn = { type: 'turn'; from: string; window: LinkedWindow; session: string; key: string; seq: number | null };
type LinkedSession = { type: 'session'; from: string; window: LinkedWindow; session: string };
type LinkedPresence = { type: 'hello' | 'here' | 'bye'; from: string; window?: LinkedWindow; follows?: boolean; session?: string | null };
type LinkedMessage = LinkedTurn | LinkedSession | LinkedPresence;
