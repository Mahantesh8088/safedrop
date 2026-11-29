import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import {
  Send,
  RotateCcw,
  Plus,
  Loader2,
  AlertTriangle,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  ArrowRight,
  Database,
  Sparkles,
  Copy,
  Check,
} from 'lucide-react';
import {
  api,
  formatINR,
  type AssistantChatResponse,
  type AssistantConfirmResponse,
  type AssistantMessage,
  type AssistantPendingAction,
  type AssistantStatus,
} from '../lib/api';

export const SUGGESTED_PROMPTS = [
  'What are my high-risk and low-risk orders?',
  'What needs my attention today?',
  'Which couriers and cities have the highest RTO risk?',
  'Simulate ProofPay for a ₹3,500 COD order in Patna.',
  'Summarize my sales this week.',
  'Which products are running low?',
] as const;

interface AssistantChatPanelProps {
  conversationId: string | null;
  onConversationChange: (conversationId: string | null) => void;
  onConversationUpdated?: () => void;
  onInspectOrder: (orderId: string) => void;
  onDataMutated?: () => void;
  status: AssistantStatus | null;
  compact?: boolean;
  onCloseDrawer?: () => void;
}

interface ChatErrorState {
  message: string;
  code?: string;
  retryable: boolean;
  failedPrompt: string;
}

const ORDER_ID_REGEX = /\b(SD-(?:IMP-)?[A-Z0-9-]{3,20})\b/g;

function renderInlineTokens(
  text: string,
  onInspectOrder: (orderId: string) => void,
  keyPrefix: string
): React.ReactNode[] {
  // Split on **bold** segments first, then highlight inline `code` and clickable SD-... order IDs
  const boldParts = text.split(/(\*\*[^*]+\*\*)/g);
  const nodes: React.ReactNode[] = [];

  boldParts.forEach((part, bIdx) => {
    const isBold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    const inner = isBold ? part.slice(2, -2) : part;

    const codeParts = inner.split(/(`[^`]+`)/g);
    const innerNodes: React.ReactNode[] = [];

    codeParts.forEach((cp, cIdx) => {
      if (cp.startsWith('`') && cp.endsWith('`') && cp.length > 2) {
        innerNodes.push(
          <code
            key={`${keyPrefix}-b${bIdx}-c${cIdx}`}
            className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[12px] text-slate-800"
          >
            {cp.slice(1, -1)}
          </code>
        );
        return;
      }

      let lastIndex = 0;
      let match: RegExpExecArray | null;
      ORDER_ID_REGEX.lastIndex = 0;
      let mIdx = 0;

      while ((match = ORDER_ID_REGEX.exec(cp)) !== null) {
        if (match.index > lastIndex) {
          innerNodes.push(cp.slice(lastIndex, match.index));
        }
        const orderId = match[1];
        innerNodes.push(
          <button
            key={`${keyPrefix}-b${bIdx}-c${cIdx}-o${mIdx++}`}
            type="button"
            onClick={() => onInspectOrder(orderId)}
            className="inline font-mono text-[12.5px] font-semibold text-[#0F172A] underline decoration-slate-300 underline-offset-2 hover:text-emerald-700 hover:decoration-emerald-500 transition-colors cursor-pointer"
            title={`Inspect order ${orderId}`}
          >
            {orderId}
          </button>
        );
        lastIndex = match.index + match[0].length;
      }

      if (lastIndex < cp.length) {
        innerNodes.push(cp.slice(lastIndex));
      }
    });

    if (isBold) {
      nodes.push(
        <strong key={`${keyPrefix}-b${bIdx}`} className="font-semibold text-[#0F172A]">
          {innerNodes}
        </strong>
      );
    } else {
      nodes.push(<React.Fragment key={`${keyPrefix}-b${bIdx}`}>{innerNodes}</React.Fragment>);
    }
  });

  return nodes;
}

function parseMarkdownTableRow(line: string): string[] {
  const stripped = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return stripped.split('|').map((cell) => cell.trim());
}

function isMarkdownTableSeparator(line: string): boolean {
  const cells = parseMarkdownTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function SafeMessageContent({
  content,
  onInspectOrder,
}: {
  content: string;
  onInspectOrder: (orderId: string) => void;
}) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: { ordered: boolean; text: string }[] = [];

  const flushList = (idxKey: number) => {
    if (listItems.length === 0) return;
    const isOrdered = listItems[0].ordered;
    const ListTag = isOrdered ? 'ol' : 'ul';
    blocks.push(
      <ListTag
        key={`list-${idxKey}`}
        className={`my-2 space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700 ${
          isOrdered ? 'list-decimal' : 'list-disc'
        }`}
      >
        {listItems.map((item, i) => (
          <li key={`li-${idxKey}-${i}`}>
            {renderInlineTokens(item.text, onInspectOrder, `li-${idxKey}-${i}`)}
          </li>
        ))}
      </ListTag>
    );
    listItems = [];
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const trimmed = lines[idx].trim();

    if (!trimmed) {
      flushList(idx);
      continue;
    }

    // Markdown table block: header line with pipes followed by separator line `| --- | --- |`
    if (
      trimmed.includes('|') &&
      idx + 1 < lines.length &&
      lines[idx + 1].trim().includes('|') &&
      isMarkdownTableSeparator(lines[idx + 1])
    ) {
      flushList(idx);
      const headers = parseMarkdownTableRow(trimmed);
      const rows: string[][] = [];
      let rIdx = idx + 2;
      while (rIdx < lines.length && lines[rIdx].trim().includes('|')) {
        rows.push(parseMarkdownTableRow(lines[rIdx]));
        rIdx++;
      }

      blocks.push(
        <div
          key={`tbl-${idx}`}
          className="my-2.5 overflow-x-auto rounded-lg border border-slate-200 bg-white"
        >
          <table className="min-w-full border-collapse text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={`th-${idx}-${hIdx}`}
                    className="px-3 py-2 font-semibold text-slate-700 whitespace-nowrap"
                  >
                    {renderInlineTokens(h, onInspectOrder, `th-${idx}-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row, rowIdx) => (
                <tr key={`tr-${idx}-${rowIdx}`} className="hover:bg-slate-50/70">
                  {headers.map((_, colIdx) => (
                    <td
                      key={`td-${idx}-${rowIdx}-${colIdx}`}
                      className="px-3 py-2 text-slate-700 align-top whitespace-nowrap"
                    >
                      {renderInlineTokens(
                        row[colIdx] ?? '',
                        onInspectOrder,
                        `td-${idx}-${rowIdx}-${colIdx}`
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );

      idx = rIdx - 1;
      continue;
    }

    const bulletMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
    const orderedMatch = /^\d+\.\s+(.+)$/.exec(trimmed);

    if (bulletMatch) {
      if (listItems.length > 0 && listItems[0].ordered) flushList(idx);
      listItems.push({ ordered: false, text: bulletMatch[1] });
      continue;
    }

    if (orderedMatch) {
      if (listItems.length > 0 && !listItems[0].ordered) flushList(idx);
      listItems.push({ ordered: true, text: orderedMatch[1] });
      continue;
    }

    flushList(idx);

    if (/^-{3,}$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${idx}`} className="my-2.5 border-slate-200" />);
      continue;
    }

    if (trimmed.startsWith('> ')) {
      blocks.push(
        <blockquote
          key={`bq-${idx}`}
          className="my-2 border-l-2 border-slate-300 pl-3 text-xs leading-relaxed text-slate-600"
        >
          {renderInlineTokens(trimmed.slice(2), onInspectOrder, `bq-${idx}`)}
        </blockquote>
      );
      continue;
    }

    const headingMatch = /^#{1,3}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push(
        <h4
          key={`h-${idx}`}
          className="mt-3 mb-1 font-display text-sm font-bold text-[#0F172A] first:mt-0"
        >
          {renderInlineTokens(headingMatch[1], onInspectOrder, `h-${idx}`)}
        </h4>
      );
      continue;
    }

    blocks.push(
      <p key={`p-${idx}`} className="text-sm leading-relaxed text-slate-700 my-1.5 first:mt-0 last:mb-0">
        {renderInlineTokens(trimmed, onInspectOrder, `p-${idx}`)}
      </p>
    );
  }

  flushList(lines.length);

  return <div className="space-y-1 break-words">{blocks}</div>;
}

function ActionConfirmationCard({
  action,
  busy,
  onResolve,
  onInspectOrder,
}: {
  action: AssistantPendingAction;
  busy: boolean;
  onResolve: (actionId: string, confirmed: boolean) => void;
  onInspectOrder: (orderId: string) => void;
}) {
  const isPending = action.status === 'pending';

  return (
    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
        <div className="font-semibold text-[#0F172A]">
          {isPending ? 'Confirmation Required — Order Status Update' : 'Order Update Action'}
        </div>
        {action.status === 'confirmed' && (
          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Confirmed
          </span>
        )}
        {action.status === 'cancelled' && (
          <span className="inline-flex items-center gap-1 font-semibold text-slate-500">
            <XCircle className="h-3.5 w-3.5" />
            Cancelled
          </span>
        )}
        {action.status === 'expired' && (
          <span className="font-semibold text-amber-700">Expired</span>
        )}
      </div>

      <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-600">
        <div>
          <span className="text-slate-400">Order:</span>{' '}
          <button
            type="button"
            onClick={() => onInspectOrder(action.target_order_id)}
            className="font-mono font-semibold text-[#0F172A] underline decoration-slate-300 underline-offset-2 hover:text-emerald-700 cursor-pointer"
          >
            {action.target_order_id}
          </button>
        </div>
        <div>
          <span className="text-slate-400">Customer:</span>{' '}
          <span className="font-medium text-slate-800">{action.customer_name}</span>
          {' · '}
          <span className="font-mono tabular-nums text-slate-800">{formatINR(action.order_value)}</span>
        </div>
        <div className="sm:col-span-2 flex flex-wrap items-center gap-1.5">
          <span className="text-slate-400">Change:</span>
          <span className="font-medium text-slate-700">{action.current_status}</span>
          <ArrowRight className="h-3 w-3 text-slate-400" />
          <span className="font-semibold text-[#0F172A]">{action.proposed_status}</span>
        </div>
        {action.reason && (
          <div className="sm:col-span-2 text-slate-600">
            <span className="text-slate-400">Reason:</span> {action.reason}
          </div>
        )}
      </div>

      {isPending && (
        <div className="mt-3 flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
          <button
            type="button"
            disabled={busy}
            onClick={() => onResolve(action.action_id, true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            Confirm Update
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onResolve(action.action_id, false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

export function AssistantChatPanel({
  conversationId,
  onConversationChange,
  onConversationUpdated,
  onInspectOrder,
  onDataMutated,
  status,
  compact = false,
  onCloseDrawer,
}: AssistantChatPanelProps) {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [sending, setSending] = useState(false);
  const [resolvingActionId, setResolvingActionId] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<ChatErrorState | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<number | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const skipNextFetchConvIdRef = useRef<string | null>(null);

  // Load messages when conversationId changes
  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      setErrorState(null);
      return;
    }

    // Do not wipe & re-fetch when we just created this conversation in sendMessageText
    if (skipNextFetchConvIdRef.current === conversationId) {
      skipNextFetchConvIdRef.current = null;
      return;
    }

    let cancelled = false;
    setLoadingHistory(true);
    setErrorState(null);

    api
      .get<{ conversation_id: string; messages: AssistantMessage[] }>(
        `/assistant/conversations/${encodeURIComponent(conversationId)}`
      )
      .then((res) => {
        if (!cancelled) {
          const list = Array.isArray(res.data?.messages)
            ? res.data.messages.filter((m): m is AssistantMessage => Boolean(m && typeof m.content === 'string'))
            : [];
          setMessages(list);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setErrorState({
            message: 'Unable to load this conversation. Start a new conversation or try again.',
            retryable: false,
            failedPrompt: '',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });

    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, sending, errorState]);

  const handleStartNewConversation = () => {
    onConversationChange(null);
    setMessages([]);
    setErrorState(null);
    setInputValue('');
    textareaRef.current?.focus();
  };

  const sendMessageText = async (rawText: string, isRetry = false) => {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;

    setErrorState(null);
    setSending(true);
    if (!isRetry) {
      setInputValue('');
    }

    // Optimistic user bubble when not retrying an already-displayed message
    const tempId = -Date.now();
    if (!isRetry) {
      const optimisticUserMsg: AssistantMessage = {
        id: tempId,
        conversation_id: conversationId ?? 'pending',
        role: 'user',
        content: trimmed,
        tools_used: [],
        data_sources: [],
        is_demo_data: false,
        pending_action: null,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUserMsg]);
    }

    try {
      const res = await api.post<AssistantChatResponse>(
        '/assistant/chat',
        {
          message: trimmed,
          conversation_id: conversationId ?? undefined,
        },
        { timeout: 60000 }
      );

      const returnedConvId = res.data?.conversation_id;
      const assistantMsg = res.data?.message;

      if (!returnedConvId || !assistantMsg || typeof assistantMsg.content !== 'string') {
        throw new Error('SafeDrop AI returned an unexpected response format. Please retry.');
      }

      if (returnedConvId !== conversationId) {
        skipNextFetchConvIdRef.current = returnedConvId;
        onConversationChange(returnedConvId);
      }

      setMessages((prev) => {
        const cleaned = prev.map((m) =>
          m.id === tempId ? { ...m, conversation_id: returnedConvId } : m
        );
        return [
          ...cleaned,
          {
            ...assistantMsg,
            tools_used: Array.isArray(assistantMsg.tools_used) ? assistantMsg.tools_used : [],
            data_sources: Array.isArray(assistantMsg.data_sources) ? assistantMsg.data_sources : [],
          },
        ];
      });
      onConversationUpdated?.();
    } catch (err) {
      // Remove optimistic message on failure if not a retry, so retry cleanly re-adds or displays cleanly
      let message = 'SafeDrop AI could not complete your request. Please try again.';
      let code: string | undefined;
      let retryable = true;

      if (axios.isAxiosError(err)) {
        const apiErr = err.response?.data?.error;
        if (apiErr?.message) {
          message = String(apiErr.message);
        }
        if (apiErr?.code) {
          code = String(apiErr.code);
        }
        if (typeof apiErr?.details?.retryable === 'boolean') {
          retryable = apiErr.details.retryable;
        } else if (err.response?.status === 403 || err.response?.status === 400) {
          retryable = false;
        }
      }

      setErrorState({
        message,
        code,
        retryable,
        failedPrompt: trimmed,
      });
    } finally {
      setSending(false);
    }
  };

  const handleResolveAction = async (actionId: string, confirmed: boolean) => {
    if (resolvingActionId) return;
    setResolvingActionId(actionId);
    setErrorState(null);

    try {
      const res = await api.post<AssistantConfirmResponse>('/assistant/actions/confirm', {
        action_id: actionId,
        confirmed,
      });

      const outcome = res.data;
      setMessages((prev) => {
        const updated = prev.map((m) =>
          m.pending_action?.action_id === actionId
            ? {
                ...m,
                pending_action: {
                  ...m.pending_action,
                  status: outcome.status,
                },
              }
            : m
        );
        return [...updated, outcome.message];
      });

      if (confirmed) {
        onDataMutated?.();
      }
      onConversationUpdated?.();
    } catch (err) {
      let msg = 'Could not resolve this action. Please refresh and try again.';
      if (axios.isAxiosError(err) && err.response?.data?.error?.message) {
        msg = String(err.response.data.error.message);
      }
      setErrorState({
        message: msg,
        retryable: false,
        failedPrompt: '',
      });
    } finally {
      setResolvingActionId(null);
    }
  };

  const handleCopy = (msgId: number, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => {
        setCopiedMsgId(msgId);
        setTimeout(() => setCopiedMsgId(null), 1800);
      });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessageText(inputValue);
    }
  };

  const showEmptyWelcome = !loadingHistory && messages.length === 0;

  return (
    <div className="flex h-full flex-col bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 bg-white shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F172A] text-white shrink-0">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-sm font-bold text-[#0F172A] truncate">
              SafeDrop AI
            </h2>
            <p className="text-xs text-slate-500 truncate">
              Seller business assistant · Orders, sales, delivery &amp; RTO risk
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleStartNewConversation}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-[#0F172A] transition-colors cursor-pointer"
            aria-label="Start a new conversation"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New chat</span>
          </button>
          {onCloseDrawer && (
            <button
              type="button"
              onClick={onCloseDrawer}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-[#0F172A] transition-colors cursor-pointer"
              aria-label="Close SafeDrop AI drawer"
            >
              Close
            </button>
          )}
        </div>
      </div>

      {/* Server configuration warning when GEMINI_API_KEY is missing */}
      {status && !status.configured && (
        <div
          role="alert"
          className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex items-start gap-2 shrink-0"
        >
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Gemini API key is not configured on the server.</span>{' '}
            Set <code className="font-mono">GEMINI_API_KEY</code> in your server environment or
            Secrets panel and restart to enable SafeDrop AI responses.
          </div>
        </div>
      )}

      {/* Messages area */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto px-4 py-5 space-y-4 bg-[#F8FAFC]"
        role="log"
        aria-live="polite"
        aria-label="SafeDrop AI conversation history"
      >
        {loadingHistory ? (
          <div className="flex items-center justify-center py-12 text-xs text-slate-500 gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
            Loading conversation...
          </div>
        ) : showEmptyWelcome ? (
          <div className="max-w-2xl mx-auto space-y-5 py-2">
            {/* Welcoming Assistant Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                <span className="font-display text-sm font-bold text-[#0F172A]">
                  Welcome to SafeDrop AI
                </span>
              </div>
              <p className="text-sm leading-relaxed text-slate-600">
                I can analyze your high-risk vs. low-risk orders, explain ML risk drivers, pinpoint
                city &amp; courier RTO hotspots, inspect customer risk history, run ProofPay &amp;
                savings what-if simulations, review sales trends, or draft customer replies.
              </p>
              <div className="pt-1 text-xs text-slate-500 space-y-1">
                <p>
                  Store answers are grounded in your verified SafeDrop database (currently running
                  with demo order data) and require your explicit confirmation before changing any
                  order status.
                </p>
              </div>
            </div>

            {/* Suggested Prompt Chips */}
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-slate-500">Suggested questions</div>
              <div className="flex flex-wrap gap-2">
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={sending}
                    onClick={() => void sendMessageText(prompt)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 hover:text-[#0F172A] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4 max-w-3xl mx-auto">
            {messages
              .filter((msg): msg is AssistantMessage => Boolean(msg && typeof msg.content === 'string'))
              .map((msg) => {
                const isUser = msg.role === 'user';
                const sources = Array.isArray(msg.data_sources) ? msg.data_sources : [];
                return (
                  <div
                    key={msg.id}
                    className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[90%] sm:max-w-[84%] rounded-xl px-4 py-3 ${
                        isUser
                          ? 'bg-[#0F172A] text-white'
                          : 'bg-white border border-slate-200 text-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-1">
                        <span
                          className={`text-[11px] font-semibold ${
                            isUser ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          {isUser ? 'You' : 'SafeDrop AI'}
                        </span>
                        {!isUser && (
                          <button
                            type="button"
                            onClick={() => handleCopy(msg.id, msg.content)}
                            className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
                            aria-label="Copy assistant response"
                          >
                            {copiedMsgId === msg.id ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-600" />
                                <span className="text-emerald-700">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {isUser ? (
                        <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                          {msg.content}
                        </p>
                      ) : (
                        <>
                          <SafeMessageContent
                            content={msg.content}
                            onInspectOrder={onInspectOrder}
                          />

                          {msg.pending_action && (
                            <ActionConfirmationCard
                              action={msg.pending_action}
                              busy={resolvingActionId === msg.pending_action.action_id}
                              onResolve={handleResolveAction}
                              onInspectOrder={onInspectOrder}
                            />
                          )}

                          {sources.length > 0 && (
                            <div className="mt-3 pt-2 border-t border-slate-100 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                              <Database className="h-3 w-3 text-slate-400 shrink-0" />
                              <span>
                                Verified SafeDrop Data · {sources.join(', ')}
                              </span>
                              {msg.is_demo_data && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-amber-700 font-medium">Demo Dataset</span>
                                </>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}

            {sending && (
              <div className="flex justify-start">
                <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 flex items-center gap-2.5">
                  <Loader2 className="h-4 w-4 animate-spin text-[#0F172A]" />
                  <span>SafeDrop AI is reviewing your request...</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Error banner with retry */}
        {errorState && (
          <div
            role="alert"
            className="max-w-3xl mx-auto rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-semibold">Request could not be completed</div>
                <p className="text-red-800">{errorState.message}</p>
              </div>
            </div>
            {errorState.retryable && errorState.failedPrompt && (
              <button
                type="button"
                disabled={sending}
                onClick={() => void sendMessageText(errorState.failedPrompt, true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100 disabled:opacity-50 shrink-0 transition-colors cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry
              </button>
            )}
          </div>
        )}
      </div>

      {/* Quick prompt row when conversation already started (non-compact only) */}
      {!compact && messages.length > 0 && (
        <div className="border-t border-slate-100 bg-white px-4 py-2 flex items-center gap-2 overflow-x-auto shrink-0">
          <span className="text-[11px] text-slate-400 shrink-0">Quick ask:</span>
          {SUGGESTED_PROMPTS.slice(0, 4).map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={sending}
              onClick={() => void sendMessageText(prompt)}
              className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-[#0F172A] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessageText(inputValue);
        }}
        className="border-t border-slate-200 bg-white p-3 shrink-0"
      >
        <div className="flex items-end gap-2">
          <label htmlFor="safedrop-ai-input" className="sr-only">
            Ask SafeDrop AI a question
          </label>
          <textarea
            id="safedrop-ai-input"
            ref={textareaRef}
            rows={1}
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={sending}
            maxLength={4000}
            placeholder="Ask about orders, sales, RTO risk, customer replies, or e-commerce strategy..."
            className="flex-1 resize-none rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#0F172A] focus:outline-none disabled:bg-slate-50 max-h-32"
          />
          <button
            type="submit"
            disabled={sending || !inputValue.trim()}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-45 transition-colors shrink-0 cursor-pointer"
            aria-label="Send message to SafeDrop AI"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span className="hidden sm:inline">Send</span>
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
          <span>Press Enter to send · Shift+Enter for a new line</span>
          <span>Click any order ID in replies to inspect full risk details</span>
        </div>
      </form>
    </div>
  );
}
