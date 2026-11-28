import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { validateChatMessage } from '../lib/formRules';
import { roleLabel } from '../lib/roles';
import { useCloudRuntime } from '../lib/connectivity';

type Peer = {
  id: number;
  username: string;
  full_name: string;
  role: string;
};

type Thread = {
  id: number;
  peer_user_id: number;
  peer_name: string;
  peer_role: string;
  last_message?: string;
  unread: number;
  updated_at: string;
};

type Message = {
  id: number;
  body: string;
  sender_role: string;
  sender_user_id?: number;
  sender_name?: string;
  via: string;
  created_at: string;
};

export default function ChatPage() {
  const { user } = useAuth();
  const runtime = useCloudRuntime();
  const [params] = useSearchParams();
  const initialPeer = Number(params.get('peer') || params.get('supplier') || 0);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [peerUserId, setPeerUserId] = useState<number>(0);
  const [threadId, setThreadId] = useState<number>(0);
  const [messages, setMessages] = useState<Message[]>([]);
  const [threadMeta, setThreadMeta] = useState<{ peer_name?: string; peer_role?: string; peer_phone?: string }>(
    {}
  );
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadThreads = async () => {
    const list = await api<Thread[]>('chat:listThreads');
    setThreads(list);
  };

  const openPeer = async (pid: number) => {
    if (!pid) return;
    setPeerUserId(pid);
    const opened = await api<{ threadId: number; peerUserId: number }>('chat:openDm', pid);
    setThreadId(opened.threadId);
    const data = await api<{
      thread: { peer_name?: string; peer_role?: string; peer_phone?: string };
      messages: Message[];
    }>('chat:getMessages', opened.threadId);
    setThreadMeta(data.thread);
    setMessages(data.messages);
    loadThreads();
  };

  useEffect(() => {
    loadThreads();
    api<Peer[]>('chat:listPeers').then(setPeers);
  }, []);

  useEffect(() => {
    if (initialPeer) {
      // legacy ?supplier= is supplier_id — resolve via openThread
      if (params.get('supplier') && !params.get('peer')) {
        api<{ threadId: number; peerUserId: number }>('chat:openThread', initialPeer).then((o) =>
          openPeer(o.peerUserId)
        );
      } else {
        openPeer(initialPeer);
      }
    }
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const send = async (via: 'app' | 'whatsapp') => {
    setError('');
    const check = validateChatMessage({ body });
    if (!check.ok) {
      setError(check.errors[0]);
      return;
    }
    if (!peerUserId || !threadId) {
      setError('Select someone to chat with');
      return;
    }

    if (via === 'whatsapp') {
      const wa = await api<{ ok: boolean; error?: string }>('chat:openWhatsApp', {
        thread_id: threadId,
        peer_user_id: peerUserId,
        body,
      });
      if (!wa.ok) {
        setError(wa.error || 'WhatsApp unavailable');
        return;
      }
    } else {
      const res = await api<{ ok: boolean; error?: string }>('chat:send', {
        thread_id: threadId,
        peer_user_id: peerUserId,
        body,
        via: 'app',
      });
      if (!res.ok) {
        setError(res.error || 'Send failed');
        return;
      }
    }
    setBody('');
    openPeer(peerUserId);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Messages</h2>
          <p>
            {runtime.messagingActive
              ? 'Online — cloud messaging active. Local history stays available offline.'
              : 'Offline-safe — messages save locally and queue for cloud when you reconnect.'}
          </p>
        </div>
        {runtime.pendingChat > 0 && (
          <span className="badge warn">{runtime.pendingChat} waiting to sync</span>
        )}
      </div>

      <div className="chat-layout">
        <aside className="panel chat-sidebar">
          <div className="panel-head">
            <h3>Inbox</h3>
          </div>
          <div className="panel-body" style={{ padding: 0 }}>
            <div className="field" style={{ padding: '0.55rem 0.65rem' }}>
              <label>New chat</label>
              <select
                value=""
                onChange={(e) => {
                  const id = Number(e.target.value);
                  if (id) openPeer(id);
                }}
              >
                <option value="">Select a person…</option>
                {peers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name} ({roleLabel(p.role)})
                  </option>
                ))}
              </select>
            </div>
            {threads.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`chat-thread ${peerUserId === t.peer_user_id ? 'active' : ''}`}
                onClick={() => openPeer(t.peer_user_id)}
              >
                <strong>{t.peer_name}</strong>
                <span className="muted">
                  {roleLabel(t.peer_role)} · {t.last_message || 'No messages yet'}
                </span>
                {t.unread > 0 && <span className="badge">{t.unread}</span>}
              </button>
            ))}
            {threads.length === 0 && <div className="empty">No conversations yet</div>}
          </div>
        </aside>

        <section className="panel chat-main">
          <div className="panel-head">
            <h3>
              {threadMeta.peer_name || 'Select a person'}
              {threadMeta.peer_role ? (
                <span className="muted" style={{ fontWeight: 400, marginLeft: 8 }}>
                  {roleLabel(threadMeta.peer_role)}
                </span>
              ) : null}
            </h3>
          </div>
          <div className="chat-messages">
            {!peerUserId && (
              <div className="empty-state">
                <strong>Start a conversation</strong>
                <span>Pick someone from the list for a private chat</span>
              </div>
            )}
            {messages.map((m) => {
              const mine = Number(m.sender_user_id) === Number(user?.id);
              return (
                <div key={m.id} className={`chat-bubble ${mine ? 'mine' : 'theirs'}`}>
                  <div className="chat-meta">
                    {m.sender_name || m.sender_role}
                    {m.via === 'whatsapp' ? ' · WhatsApp' : ''}
                    <span> · {m.created_at}</span>
                  </div>
                  <div>{m.body}</div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
          <div className="chat-composer">
            {error && <div className="error">{error}</div>}
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Type a message…"
              rows={2}
              disabled={!peerUserId}
            />
            <div className="btn-row">
              <button
                className="btn"
                type="button"
                disabled={!body.trim() || !peerUserId}
                onClick={() => send('app')}
              >
                Send
              </button>
              <button
                className="btn secondary"
                type="button"
                disabled={!body.trim() || !peerUserId}
                onClick={() => send('whatsapp')}
              >
                Send on WhatsApp
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
