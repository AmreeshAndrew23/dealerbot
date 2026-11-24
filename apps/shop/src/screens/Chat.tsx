// Chat with one dealer: the order assistant answers, or the dealer's staff when they take over.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type Chat, type ChatMessage, type Dealer } from "../api";
import { Icon, dayHeading, dayKey, go, rich, timeFmt } from "../ui";
import { MAX_SECONDS, canRecord, transcribe, useRecorder } from "../voice";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

interface Pending {
  client_id: string;
  text: string;
  at: string;
  failed: boolean;
}

export function ChatView({ dealer, prefill }: { dealer: Dealer; prefill: string }) {
  const qc = useQueryClient();
  const key = ["chat", dealer.id];
  const chat = useQuery({ queryKey: key, queryFn: () => api<Chat>(`/dealers/${dealer.id}/messages`), refetchInterval: 4_000 });
  // Opening the chat reads the dealer's messages: refresh the unread counts when something new came.
  const newest = chat.data?.items.at(-1)?.id;
  useEffect(() => {
    if (newest) void qc.invalidateQueries({ queryKey: ["me"] });
  }, [newest, qc]);

  const [pending, setPending] = useState<Pending[]>([]);
  const [waiting, setWaiting] = useState(0);
  const [text, setText] = useState(prefill);
  // Words from a voice recording wait in the box with a reminder to check them: nothing is sent
  // until the shop presses send, so a mishearing never becomes an order.
  const [heard, setHeard] = useState(false);
  const micOk = canRecord();
  const voice = useRecorder(async (audio) => {
    try {
      const words = await transcribe(dealer.id, audio);
      setText((t) => (t.trim() ? `${t.trim()} ${words}` : words));
      setHeard(true);
      voice.setState({ kind: "idle" });
      requestAnimationFrame(() => {
        if (box.current) {
          box.current.focus();
          grow(box.current);
        }
      });
    } catch (e) {
      voice.setState({ kind: "error", message: e instanceof ApiError ? e.message : "Could not send the recording. Check your internet and try again." });
    }
  });

  const deliver = async (p: Pending) => {
    setPending((list) => list.map((x) => (x.client_id === p.client_id ? { ...x, failed: false } : x)));
    setWaiting((n) => n + 1);
    try {
      // The same client_id on a retry is stored and answered once.
      await api(`/dealers/${dealer.id}/messages`, { method: "POST", body: { text: p.text, client_id: p.client_id } });
      await qc.invalidateQueries({ queryKey: key });
      setPending((list) => list.filter((x) => x.client_id !== p.client_id));
      void qc.invalidateQueries({ queryKey: ["orders"] });
      void qc.invalidateQueries({ queryKey: ["me"] });
    } catch {
      setPending((list) => list.map((x) => (x.client_id === p.client_id ? { ...x, failed: true } : x)));
    } finally {
      setWaiting((n) => n - 1);
    }
  };
  const send = (raw: string) => {
    const t = raw.trim();
    if (!t) return;
    const p: Pending = { client_id: crypto.randomUUID(), text: t, at: new Date().toISOString(), failed: false };
    setPending((list) => [...list, p]);
    setText("");
    setHeard(false);
    if (prefill) go(`/d/${dealer.id}/chat`, true);
    void deliver(p);
  };

  const box = useRef<HTMLTextAreaElement>(null);
  const grow = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  };
  useEffect(() => {
    if (!text && box.current) box.current.style.height = "";
    if (prefill && box.current) {
      box.current.focus();
      grow(box.current);
    }
  }, [text, prefill]);
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends on a computer; on a phone the Enter key makes a new line and the button sends.
    if (e.key === "Enter" && !e.shiftKey && !matchMedia("(pointer: coarse)").matches) {
      e.preventDefault();
      send(text);
    }
  };

  const items = chat.data?.items ?? [];
  const scroller = useRef<HTMLDivElement>(null);
  const lastKey = `${items.at(-1)?.id ?? ""}:${pending.length}:${waiting}`;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastKey]);

  const withStaff = chat.data?.with_staff ?? false;
  const empty = chat.data && items.length === 0 && pending.length === 0;

  return (
    <>
      <div className="messages" ref={scroller} aria-live="polite">
        {chat.isPending && <div className="note">Loading…</div>}
        {chat.error && !chat.data && <div className="note">Could not load the chat. Check your internet.</div>}
        {empty && (
          <div className="welcome">
            <h2>Vanakkam{dealer.contact_name ? `, ${dealer.contact_name}` : ""} 🙏</h2>
            <p>
              Type your order the way you would say it, in English, Tamil or Tanglish. For example: <em>2 box Good Day, 1 case Marie Gold</em>.
              {micOk ? " Or tap the microphone and say it." : ""} Or pick items from the price list.
            </p>
            <div className="chips">
              <button className="chip" onClick={() => send("Hi")}>
                Say hi
              </button>
              <button className="chip" onClick={() => go(`/d/${dealer.id}/prices`, true)}>
                Open the price list
              </button>
            </div>
          </div>
        )}
        {items.map((m, i) => (
          <Fragment key={m.id}>
            {(i === 0 || dayKey.format(new Date(items[i - 1]!.at)) !== dayKey.format(new Date(m.at))) && <div className="day">{dayHeading(m.at)}</div>}
            <Bubble m={m} dealer={dealer.name} />
          </Fragment>
        ))}
        {pending.map((p) => (
          <div key={p.client_id} className={`bubble me${p.failed ? " failed" : " sending"}`}>
            <div>{p.text}</div>
            <div className="meta">
              {p.failed ? (
                <button className="retry" onClick={() => void deliver(p)}>
                  Not sent. Tap to try again
                </button>
              ) : (
                "Sending…"
              )}
            </div>
          </div>
        ))}
        {waiting > 0 && !withStaff && (
          <div className="bubble them typing" aria-label="The assistant is typing">
            <span />
            <span />
            <span />
          </div>
        )}
      </div>
      {withStaff && <div className="staff-note">A person at {dealer.name} is handling this chat and will reply here.</div>}
      {!withStaff && items.length > 0 && pending.length === 0 && (
        <div className="quick" role="group" aria-label="Quick replies">
          {/* YES only while the assistant's last message asks for it, so a stray tap orders nothing. */}
          {chat.data?.awaiting_confirmation && items.at(-1)?.from === "assistant" && (
            <button className="chip small strong" onClick={() => send("YES")}>
              YES, place the order
            </button>
          )}
          <button className="chip small" onClick={() => send("Where is my order?")}>
            Where is my order?
          </button>
          <button className="chip small" onClick={() => send("STAFF")}>
            Talk to staff
          </button>
        </div>
      )}
      {voice.state.kind === "error" && (
        <div className="voice-note bad" role="alert">
          {voice.state.message}
          <button className="retry" onClick={() => voice.setState({ kind: "idle" })}>
            OK
          </button>
        </div>
      )}
      {heard && text.trim() && voice.state.kind === "idle" && <div className="voice-note">Check the words we heard, fix any mistakes, then send.</div>}
      {voice.state.kind === "recording" || voice.state.kind === "working" ? (
        <div className="composer recording" aria-live="polite">
          {voice.state.kind === "recording" ? (
            <>
              <button className="btn ghost round" aria-label="Cancel recording" onClick={voice.cancel}>
                <Icon name="trash" />
              </button>
              <div className="rec-status">
                <span className="rec-dot" aria-hidden="true" />
                <strong>{clock(voice.state.seconds)}</strong>
                <span className="muted">Speak your order · stops at {clock(MAX_SECONDS)}</span>
              </div>
              <button className="btn primary send" aria-label="Finish recording" onClick={voice.stop}>
                <Icon name="check" />
              </button>
            </>
          ) : (
            <div className="rec-status">
              <span className="typing inline" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span className="muted">Turning your voice into words…</span>
            </div>
          )}
        </div>
      ) : (
        <div className="composer">
          <label htmlFor="msg" className="sr-only">
            Message
          </label>
          <textarea
            id="msg"
            ref={box}
            className="input"
            rows={1}
            maxLength={2000}
            placeholder={micOk ? "Type or tap the mic to speak your order" : "Type your order or a question"}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              grow(e.currentTarget);
            }}
            onKeyDown={onKey}
          />
          {!text.trim() && micOk ? (
            <button className="btn primary send" aria-label="Record a voice order" onClick={() => void voice.start()}>
              <Icon name="mic" />
            </button>
          ) : (
            <button className="btn primary send" aria-label="Send" disabled={!text.trim()} onClick={() => send(text)}>
              <Icon name="send" />
            </button>
          )}
        </div>
      )}
    </>
  );
}

function Bubble({ m, dealer }: { m: ChatMessage; dealer: string }) {
  const mine = m.from === "me";
  return (
    <div className={`bubble ${mine ? "me" : "them"}`}>
      {m.from === "staff" && <div className="origin">{dealer} staff</div>}
      <div>{mine ? m.text : rich(m.text)}</div>
      <div className="meta">{timeFmt.format(new Date(m.at))}</div>
    </div>
  );
}
