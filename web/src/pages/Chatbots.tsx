import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { api, can, dateTime, type Me } from '../api';
import { useApi } from '../hooks';
import { t } from '../i18n';
import { Card, Empty, ErrorNote, Field, Loading, PageHeader } from '../ui';

type NodeType = 'message' | 'buttons' | 'list' | 'question' | 'condition' | 'api' | 'label' | 'flow' | 'ai' | 'handover' | 'end';
interface Option { id: string; title: string; description?: string; next?: string | null }
interface BotNode {
  id: string;
  type: NodeType;
  x: number;
  y: number;
  data: Record<string, any>;
  next?: string | null;
  else_next?: string | null;
}
interface Flow { start: string | null; nodes: BotNode[] }
interface Bot {
  id: string; name: string; phone_number_id: string | null; enabled: boolean; trigger: 'new_conversation' | 'keyword';
  keywords: string[]; language: 'nl' | 'en' | 'pap' | 'es'; flow: Flow; updated_at: string; office_id: string | null;
}
interface BotRow extends Omit<Bot, 'flow'> { steps: number; chats_30d: number; solved_30d: number; handover_30d: number; office_name: string | null }
interface Office { id: string; name: string; phone_numbers: { phone_number_id: string; display_phone: string }[] }
interface Dept { id: string; name: string; office_id: string }

/** The blocks in the palette, with their colour and what they start with. */
const BLOCKS: { type: NodeType; label: string; hint: string; color: string; preset?: Partial<BotNode> }[] = [
  { type: 'message', label: 'Message', hint: 'Send a text', color: '#d4f0f0', preset: { data: { text: 'Type your message' } } },
  { type: 'buttons', label: 'Buttons', hint: 'Up to 3 buttons', color: '#d4f0f0', preset: { data: { text: 'Choose an option', options: [{ id: 'b1', title: 'Option 1' }, { id: 'b2', title: 'Option 2' }] } } },
  { type: 'list', label: 'List', hint: 'Up to 10 options', color: '#d4f0f0', preset: { data: { text: 'Choose a subject', button: 'Options', options: [{ id: 'l1', title: 'Subject 1' }, { id: 'l2', title: 'Subject 2' }] } } },
  { type: 'question', label: 'Question', hint: 'Save the answer', color: '#ffe0bf', preset: { data: { text: 'What is your policy number?', variable: 'policy_no', validate: 'text' } } },
  { type: 'flow', label: 'Form', hint: 'WhatsApp Flows form', color: '#ffe0bf', preset: { data: { text: 'Please fill in this form.', flow_id: '', cta: 'Open form', variable: 'form' } } },
  { type: 'condition', label: 'Condition', hint: 'If / else on an answer', color: '#fff1c2', preset: { data: { variable: 'policy_no', op: 'exists', value: '' } } },
  { type: 'condition', label: 'Office hours', hint: 'Route by time', color: '#fff1c2', preset: { data: { variable: '', op: 'office_hours', value: '08:00-16:30 mon-fri' } } },
  { type: 'api', label: 'Connect to your system', hint: 'Look up data via API', color: '#eae2f8', preset: { data: { url: 'https://', variable: 'result' } } },
  { type: 'ai', label: 'AI agent', hint: 'Answers from your knowledge', color: '#eae2f8', preset: { data: { instructions: '', knowledge: '', max_turns: 8, department_id: null } } },
  { type: 'label', label: 'Label contact', hint: 'For reports and follow-up', color: '#e1edd9', preset: { data: { tag: 'interested' } } },
  { type: 'handover', label: 'Hand over to a person', hint: 'To a department inbox', color: '#e1edd9', preset: { data: { text: 'One moment please, a colleague will help you.', department_id: null } } },
  { type: 'end', label: 'End', hint: 'Close the bot', color: '#eceff1', preset: { data: { text: 'Thank you!' } } },
];
const TYPE_LABEL: Record<NodeType, string> = {
  message: 'Message', buttons: 'Buttons', list: 'List', question: 'Question', condition: 'Condition', api: 'Connect to your system',
  label: 'Label contact', flow: 'Form', ai: 'AI agent', handover: 'Hand over', end: 'End',
};
const colorOf = (n: BotNode) => BLOCKS.find((b) => b.type === n.type && (n.type !== 'condition' || (n.data.op === 'office_hours') === (b.label === 'Office hours')))?.color ?? '#eee';

/** The exits of a step: a key, a label and the target it points to. */
function outputs(n: BotNode): { key: string; label: string; target: string | null | undefined }[] {
  switch (n.type) {
    case 'buttons':
    case 'list':
      return (n.data.options as Option[]).map((o) => ({ key: `opt:${o.id}`, label: o.title, target: o.next }));
    case 'condition':
      return n.data.op === 'office_hours'
        ? [{ key: 'next', label: t('Open'), target: n.next }, { key: 'else', label: t('Closed'), target: n.else_next }]
        : [{ key: 'next', label: t('Yes'), target: n.next }, { key: 'else', label: t('No'), target: n.else_next }];
    case 'api':
      return [{ key: 'next', label: t('Found'), target: n.next }, { key: 'else', label: t('Failed'), target: n.else_next }];
    case 'message':
    case 'question':
    case 'flow':
    case 'label':
      return [{ key: 'next', label: t('Then'), target: n.next }];
    default:
      return [];
  }
}
function withTarget(n: BotNode, key: string, target: string | null): BotNode {
  if (key === 'next') return { ...n, next: target };
  if (key === 'else') return { ...n, else_next: target };
  const id = key.slice(4);
  return { ...n, data: { ...n.data, options: (n.data.options as Option[]).map((o) => (o.id === id ? { ...o, next: target } : o)) } };
}

function summary(n: BotNode, depts: Dept[]): string {
  const dept = (id?: string | null) => depts.find((d) => d.id === id)?.name ?? t('number default department');
  switch (n.type) {
    case 'message':
    case 'buttons':
    case 'list':
      return n.data.text;
    case 'question':
      return `${n.data.text} → ${n.data.variable}`;
    case 'flow':
      return `${n.data.text} [${n.data.cta}]`;
    case 'condition':
      return n.data.op === 'office_hours' ? n.data.value : `${n.data.variable} ${t(n.data.op)} ${n.data.value}`.trim();
    case 'api':
      return `POST ${n.data.url} → ${n.data.variable}`;
    case 'label':
      return `🏷 ${n.data.tag}`;
    case 'ai':
      return `${t('Answers questions, then hands over to')} ${dept(n.data.department_id)}`;
    case 'handover':
      return `→ ${dept(n.data.department_id)}`;
    case 'end':
      return n.data.text ?? '';
  }
}

export function Chatbots({ me, id }: { me: Me; id?: string }) {
  if (id) return <Builder id={id} me={me} />;
  return <BotList me={me} />;
}

function BotList({ me }: { me: Me }) {
  const { data, error, loading } = useApi<{ data: BotRow[]; ai_agent: boolean; ai_configured: boolean; per_office?: boolean; ai_own_key?: 'ok' | 'failed' | null }>('/v1/chatbots');
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const edit = can(me, 'chatbots.manage');
  const create = async () => {
    try {
      const bot = await api<Bot>('/v1/chatbots', { method: 'POST', body: { name } });
      window.location.hash = `#/chatbots/${bot.id}`;
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <>
      <PageHeader title={t('Chatbots')} sub={t('Answer common questions day and night, collect details, and hand the customer to the right department.')} />
      {data?.per_office && <p className="note note-info">{t('Your plan has chatbots per office: each chatbot belongs to one office (country).')}</p>}
      {data && (
        <p className={`note ${data.ai_agent ? 'note-ok' : 'note-info'}`}>
          {data.ai_agent ? t('The AI agent add-on is on for your company.') : t('The AI agent add-on is off. AI steps hand the customer to a colleague. Ask Lucelence to switch it on.')}
        </p>
      )}
      {data?.ai_agent && data.ai_own_key === 'failed' && (
        <p className="note note-error">{t('Your own AI key does not work. AI steps hand the customer to a colleague until a working key is saved under API & webhooks.')}</p>
      )}
      <Card>
        <ErrorNote error={error ?? err} />
        {loading && !data ? <Loading /> : !data?.data.length ? <Empty>{t('No chatbots yet.')}</Empty> : (
          <table className="table">
            <thead><tr><th>{t('Name')}</th><th>{t('Status')}</th><th>{t('Starts when')}</th><th>{t('Steps')}</th><th>{t('Chats (30 days)')}</th><th>{t('Solved by bot')}</th><th>{t('Handed over')}</th><th>{t('Changed')}</th></tr></thead>
            <tbody>
              {data.data.map((b) => (
                <tr key={b.id} className="clickable" onClick={() => (window.location.hash = `#/chatbots/${b.id}`)}>
                  <td><a href={`#/chatbots/${b.id}`}><strong>{b.name}</strong></a>{b.office_name && <div className="muted small">{b.office_name}</div>}</td>
                  <td><span className={`badge ${b.enabled ? 'badge-good' : ''}`}>{b.enabled ? t('On') : t('Off')}</span></td>
                  <td>{b.trigger === 'keyword' ? `${t('Keyword')}: ${b.keywords.join(', ')}` : t('A customer starts a chat')}</td>
                  <td>{b.steps}</td>
                  <td>{b.chats_30d}</td>
                  <td>{b.chats_30d ? `${Math.round((b.solved_30d / b.chats_30d) * 100)}%` : '—'}</td>
                  <td>{b.chats_30d ? `${Math.round((b.handover_30d / b.chats_30d) * 100)}%` : '—'}</td>
                  <td className="muted small">{dateTime(b.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {edit && (
          <form className="inline-fields" onSubmit={(e) => { e.preventDefault(); void create(); }}>
            <input placeholder={t('Name of the new chatbot')} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} aria-label={t('Name of the new chatbot')} />
            <button className="btn btn-primary">{t('New chatbot')}</button>
          </form>
        )}
      </Card>
    </>
  );
}

let seq = 0;
const newId = (type: string, flow: Flow) => {
  let id: string;
  do id = `${type}_${(++seq + flow.nodes.length).toString(36)}`; while (flow.nodes.some((n) => n.id === id));
  return id;
};

function Builder({ id, me }: { id: string; me: Me }) {
  const { data: bot, error, loading, reload } = useApi<Bot>(`/v1/chatbots/${id}`);
  const offices = useApi<{ data: Office[] }>('/v1/offices');
  const depts = useApi<{ data: Dept[] }>('/v1/departments');
  const flowsApi = useApi<{ data: { id: string; name: string; status: string }[] }>('/v1/whatsapp-flows');
  const [flow, setFlow] = useState<Flow | null>(null);
  const [meta, setMeta] = useState<Pick<Bot, 'name' | 'phone_number_id' | 'trigger' | 'keywords' | 'language' | 'office_id'> | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [panel, setPanel] = useState<'edit' | 'test' | 'settings'>('settings');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const edit = can(me, 'chatbots.manage');

  useEffect(() => {
    if (bot) {
      setFlow(bot.flow);
      setMeta({ name: bot.name, phone_number_id: bot.phone_number_id, trigger: bot.trigger, keywords: bot.keywords, language: bot.language, office_id: bot.office_id ?? null });
      setDirty(false);
    }
  }, [bot]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (loading && !bot) return <Loading />;
  if (error || !bot || !flow || !meta) return <ErrorNote error={error ?? t('Not found')} />;

  const update = (f: Flow) => { setFlow(f); setDirty(true); };
  const updateNode = (n: BotNode) => update({ ...flow, nodes: flow.nodes.map((x) => (x.id === n.id ? n : x)) });
  const removeNode = (nid: string) => {
    const strip = (x: BotNode): BotNode => {
      let y = { ...x, next: x.next === nid ? null : x.next, else_next: x.else_next === nid ? null : x.else_next };
      if (y.data.options) y = { ...y, data: { ...y.data, options: (y.data.options as Option[]).map((o) => (o.next === nid ? { ...o, next: null } : o)) } };
      return y;
    };
    update({ start: flow.start === nid ? null : flow.start, nodes: flow.nodes.filter((n) => n.id !== nid).map(strip) });
    setSelected(null);
    setPanel('settings');
  };
  const addNode = (blockIndex: number, x: number, y: number) => {
    const b = BLOCKS[blockIndex]!;
    const nid = newId(b.type, flow);
    const node: BotNode = { id: nid, type: b.type, x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), data: structuredClone(b.preset?.data ?? {}) };
    if (node.data.options) node.data.options = (node.data.options as Option[]).map((o, i) => ({ ...o, id: `${nid}_${i + 1}` }));
    if (node.type === 'ai' || node.type === 'handover') node.data.department_id = null;
    update({ start: flow.start ?? nid, nodes: [...flow.nodes, node] });
    setSelected(nid);
    setPanel('edit');
  };

  const save = async (enabled?: boolean) => {
    setSaving(true);
    setMsg({});
    try {
      await api(`/v1/chatbots/${id}`, { method: 'PUT', body: { ...meta, flow, ...(enabled !== undefined ? { enabled } : {}) } });
      setMsg({ ok: enabled === true ? t('Saved. The chatbot is on.') : enabled === false ? t('Saved. The chatbot is off.') : t('Saved.') });
      await reload();
    } catch (e) {
      setMsg({ err: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const numbers = (offices.data?.data ?? []).flatMap((o) => o.phone_numbers.map((p) => ({ ...p, office: o.name })));
  const node = flow.nodes.find((n) => n.id === selected) ?? null;

  return (
    <div className="bot-builder">
      <header className="bot-head">
        <div>
          <p className="muted small"><a href="#/chatbots">{t('Chatbots')}</a> › {meta.name}</p>
          <h1>
            {meta.name}{' '}
            <span className={`badge ${bot.enabled ? 'badge-good' : 'badge-warn'}`}>{bot.enabled ? t('On') : t('Off')}</span>
            {dirty && <span className="badge badge-info">{t('Unsaved changes')}</span>}
          </h1>
        </div>
        <div className="bot-actions">
          <button className={`btn ${panel === 'settings' ? 'btn-on' : ''}`} onClick={() => { setPanel('settings'); setSelected(null); }}>{t('Settings')}</button>
          <button className={`btn ${panel === 'test' ? 'btn-on' : ''}`} onClick={() => { setPanel('test'); setSelected(null); }}>{t('Test chat')}</button>
          {edit && <button className="btn" disabled={saving} onClick={() => save()}>{t('Save')}</button>}
          {edit && (bot.enabled
            ? <button className="btn btn-danger" disabled={saving} onClick={() => save(false)}>{t('Switch off')}</button>
            : <button className="btn btn-primary" disabled={saving} onClick={() => save(true)}>{t('Save and switch on')}</button>)}
        </div>
      </header>
      {(msg.ok || msg.err) && <p className={`note ${msg.err ? 'note-error' : 'note-ok'}`} role="status">{msg.err ?? msg.ok}</p>}
      <div className="bot-body">
        {edit && (
          <aside className="bot-palette" aria-label={t('Blocks')}>
            <h2>{t('Drag a block')}</h2>
            {BLOCKS.map((b, i) => (
              <button
                key={b.label}
                className="palette-block"
                draggable
                onDragStart={(e) => e.dataTransfer.setData('text/x-chatshout-block', String(i))}
                onClick={() => addNode(i, 40 + (flow.nodes.length % 4) * 60, 40 + flow.nodes.length * 30)}
                title={t('Drag onto the canvas, or click to add')}
              >
                <span className="swatch" style={{ background: b.color }} />
                <span><strong>{t(b.label)}</strong><span className="muted small">{t(b.hint)}</span></span>
              </button>
            ))}
          </aside>
        )}
        <Canvas
          flow={flow}
          depts={depts.data?.data ?? []}
          selected={selected}
          editable={edit}
          onSelect={(nid) => { setSelected(nid); setPanel(nid ? 'edit' : 'settings'); }}
          onMove={(nid, x, y) => update({ ...flow, nodes: flow.nodes.map((n) => (n.id === nid ? { ...n, x, y } : n)) })}
          onConnect={(from, key, to) => { const n = flow.nodes.find((x) => x.id === from); if (n) updateNode(withTarget(n, key, to)); }}
          onDrop={addNode}
        />
        <aside className="bot-side" aria-label={t('Block settings')}>
          {panel === 'test' ? (
            <TestChat botId={id} flow={flow} language={meta.language} depts={depts.data?.data ?? []} />
          ) : panel === 'edit' && node ? (
            <NodeEditor
              key={node.id}
              node={node}
              flow={flow}
              depts={depts.data?.data ?? []}
              waFlows={flowsApi.data?.data ?? []}
              editable={edit}
              onChange={updateNode}
              onStart={() => update({ ...flow, start: node.id })}
              onDelete={() => removeNode(node.id)}
            />
          ) : (
            <div className="side-stack">
              <h2>{t('Chatbot settings')}</h2>
              <Field label={t('Name')}>
                <input value={meta.name} disabled={!edit} maxLength={120} onChange={(e) => { setMeta({ ...meta, name: e.target.value }); setDirty(true); }} />
              </Field>
              {!me.user.office_id && (
                <Field label={t('Office')} hint={t('The office (country) this chatbot works for.')}>
                  <select value={meta.office_id ?? ''} disabled={!edit} onChange={(e) => { setMeta({ ...meta, office_id: e.target.value || null }); setDirty(true); }}>
                    <option value="">{t('All offices')}</option>
                    {(offices.data?.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                </Field>
              )}
              <Field label={t('WhatsApp number')}>
                <select value={meta.phone_number_id ?? ''} disabled={!edit} onChange={(e) => { setMeta({ ...meta, phone_number_id: e.target.value || null }); setDirty(true); }}>
                  <option value="">{t('All numbers')}</option>
                  {numbers.map((p) => <option key={p.phone_number_id} value={p.phone_number_id}>{p.display_phone} · {p.office}</option>)}
                </select>
              </Field>
              <Field label={t('Language of the bot')} hint={t('For the texts the bot adds itself, such as "please choose one of the options".')}>
                <select value={meta.language} disabled={!edit} onChange={(e) => { setMeta({ ...meta, language: e.target.value as Bot['language'] }); setDirty(true); }}>
                  <option value="nl">Nederlands</option>
                  <option value="en">English</option>
                  <option value="pap">Papiamentu</option>
                  <option value="es">Español</option>
                </select>
              </Field>
              <Field label={t('Starts when')}>
                <select value={meta.trigger} disabled={!edit} onChange={(e) => { setMeta({ ...meta, trigger: e.target.value as Bot['trigger'] }); setDirty(true); }}>
                  <option value="new_conversation">{t('A customer starts a chat (no bot in the last 24 hours)')}</option>
                  <option value="keyword">{t('The customer sends a keyword')}</option>
                </select>
              </Field>
              {meta.trigger === 'keyword' && (
                <Field label={t('Keywords')} hint={t('Separate with commas, for example: MENU, CLAIM, POLIS')}>
                  <input value={meta.keywords.join(', ')} disabled={!edit} onChange={(e) => { setMeta({ ...meta, keywords: e.target.value.split(',').map((k) => k.trim()).filter(Boolean) }); setDirty(true); }} />
                </Field>
              )}
              <p className="note note-info">{t('The bot stops as soon as a colleague answers in the inbox or takes the chat. Every bot should keep a "talk to a person" route.')}</p>
              <p className="note note-warn">{t('Meta allows chatbots for your own business tasks only, not general AI chat. Keep the AI agent on your own subjects.')}</p>
              <Checks flow={flow} />
              <p className="muted small">{t('Click a block to change it. Drag from the dot on the right of an exit to the block it should go to.')}</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

/** Warnings before switching on: no start, steps that lead nowhere, steps nobody reaches. */
function Checks({ flow }: { flow: Flow }) {
  const issues: string[] = [];
  if (!flow.start) issues.push(t('Choose a start block.'));
  const reach = new Set<string>();
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const walk = (nid: string | null | undefined) => {
    if (!nid || reach.has(nid)) return;
    reach.add(nid);
    const n = byId.get(nid);
    if (n) for (const o of outputs(n)) walk(o.target);
  };
  walk(flow.start);
  for (const n of flow.nodes) {
    if (!reach.has(n.id)) issues.push(t('"{name}" cannot be reached.', { name: t(TYPE_LABEL[n.type]) + ' ' + n.id }));
    for (const o of outputs(n)) if (!o.target) issues.push(t('"{exit}" of {name} goes nowhere: the bot ends there.', { exit: o.label, name: t(TYPE_LABEL[n.type]) + ' ' + n.id }));
  }
  return issues.length ? (
    <div className="note note-warn"><strong>{t('Check before switching on')}</strong><ul>{issues.slice(0, 8).map((i) => <li key={i}>{i}</li>)}</ul></div>
  ) : <p className="note note-ok">{t('Every block is connected.')}</p>;
}

const NODE_W = 248;

function Canvas(props: {
  flow: Flow; depts: Dept[]; selected: string | null; editable: boolean;
  onSelect: (id: string | null) => void; onMove: (id: string, x: number, y: number) => void;
  onConnect: (from: string, key: string, to: string | null) => void; onDrop: (block: number, x: number, y: number) => void;
}) {
  const { flow, selected, editable } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [ports, setPorts] = useState<Record<string, { x: number; y: number }>>({});
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const [wire, setWire] = useState<{ from: string; key: string; x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(() => Number(localStorage.getItem('chatshout.botZoom')) || 1);
  useEffect(() => localStorage.setItem('chatshout.botZoom', String(zoom)), [zoom]);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = area.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
  };
  // Measure where every exit dot and entry point is, after each layout.
  useLayoutEffect(() => {
    if (!area.current) return;
    const r = area.current.getBoundingClientRect();
    const next: Record<string, { x: number; y: number }> = {};
    area.current.querySelectorAll<HTMLElement>('[data-port]').forEach((el) => {
      const b = el.getBoundingClientRect();
      next[el.dataset.port!] = { x: (b.left + b.width / 2 - r.left) / zoom, y: (b.top + b.height / 2 - r.top) / zoom };
    });
    if (JSON.stringify(next) !== JSON.stringify(ports)) setPorts(next);
  });

  const width = Math.max(1400, ...flow.nodes.map((n) => n.x + NODE_W + 200));
  const height = Math.max(900, ...flow.nodes.map((n) => n.y + 400));
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
    return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
  };

  const onPointerMove = (e: RPointerEvent) => {
    if (drag) {
      const p = local(e);
      props.onMove(drag.id, Math.max(0, Math.round(p.x - drag.dx)), Math.max(0, Math.round(p.y - drag.dy)));
    } else if (wire) {
      setWire({ ...wire, ...local(e) });
    }
  };
  const onPointerUp = (e: RPointerEvent) => {
    if (wire) {
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-node]');
      const to = el?.dataset.node;
      if (to && to !== wire.from) props.onConnect(wire.from, wire.key, to);
      setWire(null);
    }
    setDrag(null);
  };

  return (
    <div className="bot-canvas-wrap">
      <div className="zoom-bar" role="group" aria-label={t('Zoom')}>
        <button type="button" onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.1) * 10) / 10))} aria-label={t('Zoom out')}>−</button>
        <span>{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => setZoom((z) => Math.min(1.4, Math.round((z + 0.1) * 10) / 10))} aria-label={t('Zoom in')}>+</button>
        <button type="button" onClick={() => {
          const w = wrap.current!.clientWidth - 40;
          const used = Math.max(...flow.nodes.map((n) => n.x + NODE_W), 400);
          setZoom(Math.max(0.6, Math.min(1, Math.floor((w / used) * 20) / 20)));
          wrap.current!.scrollTo({ left: 0, top: 0 });
        }}>{t('Fit')}</button>
      </div>
    <div
      className="bot-canvas"
      ref={wrap}
      onDragOver={(e) => editable && e.dataTransfer.types.includes('text/x-chatshout-block') && e.preventDefault()}
      onDrop={(e) => {
        const i = e.dataTransfer.getData('text/x-chatshout-block');
        if (i === '') return;
        e.preventDefault();
        const p = local(e);
        props.onDrop(Number(i), p.x - 20, p.y - 20);
      }}
    >
      <div style={{ width: width * zoom, height: height * zoom }}>
      <div
        className="bot-area"
        ref={area}
        style={{ width, height, transform: `scale(${zoom})` }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onClick={(e) => { if (e.target === area.current) props.onSelect(null); }}
      >
        <svg className="bot-wires" width={width} height={height} aria-hidden="true">
          {flow.nodes.flatMap((n) =>
            outputs(n).map((o) => {
              const a = ports[`out:${n.id}:${o.key}`];
              const b = o.target ? ports[`in:${o.target}`] : undefined;
              if (!a || !b) return null;
              return <path key={`${n.id}:${o.key}`} d={curve(a, b)} className={selected === n.id || selected === o.target ? 'wire on' : 'wire'} />;
            }),
          )}
          {flow.start && ports[`in:${flow.start}`] && (
            <path d={curve({ x: ports[`in:${flow.start}`]!.x - 60, y: ports[`in:${flow.start}`]!.y }, ports[`in:${flow.start}`]!)} className="wire start" />
          )}
          {wire && ports[`out:${wire.from}:${wire.key}`] && <path d={curve(ports[`out:${wire.from}:${wire.key}`]!, wire)} className="wire drawing" />}
        </svg>
        {flow.nodes.map((n) => (
          <div
            key={n.id}
            data-node={n.id}
            className={`bot-node${selected === n.id ? ' selected' : ''}${flow.start === n.id ? ' is-start' : ''}`}
            style={{ left: n.x, top: n.y, width: NODE_W }}
            onClick={() => props.onSelect(n.id)}
            onKeyDown={(e) => e.key === 'Enter' && props.onSelect(n.id)}
            tabIndex={0}
            role="button"
            aria-label={`${t(TYPE_LABEL[n.type])}: ${summary(n, props.depts)}`}
          >
            <div
              className="bot-node-head"
              style={{ background: colorOf(n) }}
              onPointerDown={(e) => {
                if (!editable) return;
                const p = local(e);
                setDrag({ id: n.id, dx: p.x - n.x, dy: p.y - n.y });
                props.onSelect(n.id);
              }}
            >
              <span className="port-in" data-port={`in:${n.id}`} />
              {flow.start === n.id && <span className="start-pill">{t('Start')}</span>}
              {t(n.type === 'condition' && n.data.op === 'office_hours' ? 'Office hours' : TYPE_LABEL[n.type])}
            </div>
            <div className="bot-node-body"><div className="clamp">{summary(n, props.depts)}</div></div>
            {outputs(n).map((o) => (
              <div key={o.key} className="bot-exit">
                <span>{o.label}</span>
                <span
                  className={`port-out${o.target ? ' linked' : ''}`}
                  data-port={`out:${n.id}:${o.key}`}
                  title={t('Drag to the next block')}
                  onPointerDown={(e) => {
                    if (!editable) return;
                    e.stopPropagation();
                    setWire({ from: n.id, key: o.key, ...local(e) });
                  }}
                />
              </div>
            ))}
          </div>
        ))}
      </div>
      </div>
    </div>
    </div>
  );
}

function TargetSelect({ flow, self, value, onChange, disabled }: { flow: Flow; self: string; value: string | null | undefined; onChange: (v: string | null) => void; disabled?: boolean }) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} disabled={disabled}>
      <option value="">{t('— the bot ends —')}</option>
      {flow.nodes.filter((n) => n.id !== self).map((n) => <option key={n.id} value={n.id}>{t(TYPE_LABEL[n.type])} · {n.id}</option>)}
    </select>
  );
}

function NodeEditor(props: {
  node: BotNode; flow: Flow; depts: Dept[]; waFlows: { id: string; name: string; status: string }[]; editable: boolean;
  onChange: (n: BotNode) => void; onStart: () => void; onDelete: () => void;
}) {
  const { node: n, flow, editable } = props;
  const set = (data: Record<string, any>) => props.onChange({ ...n, data: { ...n.data, ...data } });
  const options = (n.data.options ?? []) as Option[];
  const max = n.type === 'buttons' ? 3 : 10;
  const maxTitle = n.type === 'buttons' ? 20 : 24;
  const dis = !editable;
  const deptSelect = (
    <Field label={t('Department')} hint={t('Its inbox gets the conversation, with the answers as a note.')}>
      <select value={n.data.department_id ?? ''} disabled={dis} onChange={(e) => set({ department_id: e.target.value || null })}>
        <option value="">{t('Keep the department of the number')}</option>
        {props.depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
    </Field>
  );
  const textField = (label = t('Message')) => (
    <Field label={label} hint={t('Use {{name}} for the customer name and {{policy_no}} for saved answers.')}>
      <textarea rows={4} maxLength={1024} value={n.data.text ?? ''} disabled={dis} onChange={(e) => set({ text: e.target.value })} />
    </Field>
  );
  return (
    <div className="side-stack">
      <h2>{t(n.type === 'condition' && n.data.op === 'office_hours' ? 'Office hours' : TYPE_LABEL[n.type])} <span className="muted small">{n.id}</span></h2>
      {(n.type === 'message' || n.type === 'buttons' || n.type === 'list' || n.type === 'question' || n.type === 'flow') && textField()}
      {(n.type === 'handover' || n.type === 'end') && textField(t('Message (optional)'))}
      {(n.type === 'buttons' || n.type === 'list') && (
        <fieldset className="opts">
          <legend>{n.type === 'buttons' ? t('Buttons (max 3, 20 characters)') : t('Options (max 10, 24 characters)')}</legend>
          {n.type === 'list' && (
            <Field label={t('Menu button text')}><input maxLength={20} value={n.data.button} disabled={dis} onChange={(e) => set({ button: e.target.value })} /></Field>
          )}
          {options.map((o, i) => (
            <div key={o.id} className="opt-row">
              <input aria-label={t('Option {n}', { n: i + 1 })} maxLength={maxTitle} value={o.title} disabled={dis} onChange={(e) => set({ options: options.map((x) => (x.id === o.id ? { ...x, title: e.target.value } : x)) })} />
              <TargetSelect flow={flow} self={n.id} value={o.next} disabled={dis} onChange={(v) => set({ options: options.map((x) => (x.id === o.id ? { ...x, next: v } : x)) })} />
              {editable && options.length > 1 && <button type="button" className="btn btn-small btn-ghost" aria-label={t('Remove')} onClick={() => set({ options: options.filter((x) => x.id !== o.id) })}>✕</button>}
            </div>
          ))}
          {editable && options.length < max && (
            <button type="button" className="btn btn-small" onClick={() => {
              let k = options.length + 1;
              while (options.some((o) => o.id === `${n.id}_${k}`)) k++;
              set({ options: [...options, { id: `${n.id}_${k}`, title: `${t('Option')} ${options.length + 1}`, next: null }] });
            }}>{t('Add option')}</button>
          )}
        </fieldset>
      )}
      {n.type === 'question' && (
        <>
          <Field label={t('Save the answer as')} hint={t('Lower case letters, digits and _')}><input value={n.data.variable} disabled={dis} pattern="[a-z][a-z0-9_]*" onChange={(e) => set({ variable: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} /></Field>
          <Field label={t('Check the answer')}>
            <select value={n.data.validate} disabled={dis} onChange={(e) => set({ validate: e.target.value })}>
              {['text', 'number', 'email', 'date', 'phone'].map((v) => <option key={v} value={v}>{t(v)}</option>)}
            </select>
          </Field>
        </>
      )}
      {n.type === 'flow' && (
        <>
          <Field label={t('Form (WhatsApp Flow)')} hint={t('Build forms in WhatsApp Manager > Flows. Published forms appear here.')}>
            {props.waFlows.length ? (
              <select value={n.data.flow_id} disabled={dis} onChange={(e) => set({ flow_id: e.target.value })}>
                <option value="">{t('Choose a form')}</option>
                {props.waFlows.map((f) => <option key={f.id} value={f.id}>{f.name} ({f.status.toLowerCase()})</option>)}
              </select>
            ) : (
              <input value={n.data.flow_id} placeholder={t('Flow ID')} disabled={dis} inputMode="numeric" onChange={(e) => set({ flow_id: e.target.value.replace(/\D/g, '') })} />
            )}
          </Field>
          <Field label={t('Button text')}><input maxLength={30} value={n.data.cta} disabled={dis} onChange={(e) => set({ cta: e.target.value })} /></Field>
          <Field label={t('Save the answers as')}><input value={n.data.variable} disabled={dis} onChange={(e) => set({ variable: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} /></Field>
        </>
      )}
      {n.type === 'condition' && (n.data.op === 'office_hours' ? (
        <Field label={t('Open hours')} hint={t('For example 07:30-16:00 mon-fri, 08:00-13:00 mon-sat or 00:00-24:00 all. Uses the office time zone.')}>
          <input value={n.data.value} disabled={dis} onChange={(e) => set({ value: e.target.value })} />
        </Field>
      ) : (
        <>
          <Field label={t('Saved answer')}><input value={n.data.variable} disabled={dis} onChange={(e) => set({ variable: e.target.value })} /></Field>
          <Field label={t('Check')}>
            <select value={n.data.op} disabled={dis} onChange={(e) => set({ op: e.target.value })}>
              {['exists', 'equals', 'contains', 'gt', 'lt'].map((v) => <option key={v} value={v}>{t(v)}</option>)}
            </select>
          </Field>
          {n.data.op !== 'exists' && <Field label={t('Value')}><input value={n.data.value} disabled={dis} onChange={(e) => set({ value: e.target.value })} /></Field>}
        </>
      ))}
      {n.type === 'api' && (
        <>
          <Field label={t('Address of your system')} hint={t('ChatShout posts the saved answers as JSON and keeps the JSON reply. Signed with your webhook secret.')}>
            <input value={n.data.url} disabled={dis} placeholder="https://api.example.com/claims?policy={{policy_no}}" onChange={(e) => set({ url: e.target.value })} />
          </Field>
          <Field label={t('Save the reply as')} hint={t('Then use {{result.status}} in later messages.')}><input value={n.data.variable} disabled={dis} onChange={(e) => set({ variable: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} /></Field>
        </>
      )}
      {n.type === 'label' && <Field label={t('Label')}><input maxLength={40} value={n.data.tag} disabled={dis} onChange={(e) => set({ tag: e.target.value })} /></Field>}
      {n.type === 'ai' && (
        <>
          <p className="note note-info">{t('The AI agent (Claude) answers only from what you write here. It hands over to a colleague for anything else, for account questions and when the customer asks for a person.')}</p>
          <Field label={t('Instructions')} hint={t('Tone, what it may help with, what it must never do.')}>
            <textarea rows={4} maxLength={4000} value={n.data.instructions} disabled={dis} onChange={(e) => set({ instructions: e.target.value })} />
          </Field>
          <Field label={t('Knowledge')} hint={t('Opening hours, products, fees, FAQ. Paste plain text.')}>
            <textarea rows={8} maxLength={20000} value={n.data.knowledge} disabled={dis} onChange={(e) => set({ knowledge: e.target.value })} />
          </Field>
          <Field label={t('Hand over after this many answers')}>
            <input type="number" min={1} max={30} value={n.data.max_turns} disabled={dis} onChange={(e) => set({ max_turns: Math.min(30, Math.max(1, Number(e.target.value) || 1)) })} />
          </Field>
          {deptSelect}
        </>
      )}
      {n.type === 'handover' && deptSelect}
      {['message', 'question', 'flow', 'label', 'condition', 'api'].includes(n.type) && (
        <>
          <Field label={n.type === 'condition' ? (n.data.op === 'office_hours' ? t('When open, go to') : t('If yes, go to')) : n.type === 'api' ? t('When found, go to') : t('Then go to')}>
            <TargetSelect flow={flow} self={n.id} value={n.next} disabled={dis} onChange={(v) => props.onChange({ ...n, next: v })} />
          </Field>
          {(n.type === 'condition' || n.type === 'api') && (
            <Field label={n.type === 'api' ? t('When it fails, go to') : n.data.op === 'office_hours' ? t('When closed, go to') : t('If no, go to')}>
              <TargetSelect flow={flow} self={n.id} value={n.else_next} disabled={dis} onChange={(v) => props.onChange({ ...n, else_next: v })} />
            </Field>
          )}
        </>
      )}
      {editable && (
        <div className="row-actions">
          {flow.start !== n.id && <button className="btn btn-small" onClick={props.onStart}>{t('Start here')}</button>}
          <button className="btn btn-small btn-danger" onClick={props.onDelete}>{t('Delete block')}</button>
        </div>
      )}
    </div>
  );
}

interface ChatLine { from: 'bot' | 'me' | 'system'; text: string; buttons?: { id: string; title: string }[]; list?: { button: string; rows: { id: string; title: string; description?: string }[] }; form?: string }
interface SimState { node: string | null; vars: Record<string, unknown>; status: 'active' | 'handover' | 'done'; retries: number; ai_turns: number }

/** Runs the unsaved graph in a phone-like chat. Nothing is sent to WhatsApp. */
function TestChat({ botId, flow, language, depts }: { botId: string; flow: Flow; language: Bot['language']; depts: Dept[] }) {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [state, setState] = useState<SimState | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [formJson, setFormJson] = useState('{"plate": "PA-12-34", "damage": "Bumper"}');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [lines]);

  const history = useMemo(() => lines.filter((l) => l.from !== 'system').map((l) => ({ role: l.from === 'me' ? 'customer' : 'business', text: l.text })), [lines]);

  const send = async (input: Record<string, unknown>, shown: string) => {
    setBusy(true);
    setErr(null);
    const mine: ChatLine[] = shown ? [{ from: 'me', text: shown }] : [];
    setLines((l) => [...l, ...mine]);
    try {
      const r = await api<{ state: SimState; actions: any[] }>(`/v1/chatbots/${botId}/simulate`, {
        method: 'POST',
        body: { flow, language, state: input.kind === 'start' ? undefined : state, input, history: [...history, ...(shown ? [{ role: 'customer', text: shown }] : [])].slice(-40) },
      });
      const out: ChatLine[] = r.actions.map((a) => {
        if (a.kind === 'handover') return { from: 'system', text: t('Handed over to {dept}: {why}', { dept: depts.find((d) => d.id === a.department_id)?.name ?? t('the inbox'), why: t(a.reason) }) };
        if (a.kind === 'label') return { from: 'system', text: t('Label added: {tag}', { tag: a.tag }) };
        const p = a.payload;
        if (p.type === 'text') return { from: 'bot', text: p.text.body };
        const i = p.interactive;
        if (i.type === 'button') return { from: 'bot', text: i.body.text, buttons: i.action.buttons.map((b: any) => b.reply) };
        if (i.type === 'list') return { from: 'bot', text: i.body.text, list: { button: i.action.button, rows: i.action.sections[0].rows } };
        return { from: 'bot', text: i.body.text, form: i.action.parameters.flow_cta };
      });
      if (r.state.status === 'done') out.push({ from: 'system', text: t('The bot ended.') });
      setLines((l) => [...l, ...out]);
      setState(r.state);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const restart = () => { setLines([]); setState(null); void send({ kind: 'start', text: 'Hallo' }, 'Hallo'); };
  const active = state?.status === 'active';

  return (
    <div className="side-stack">
      <h2>{t('Test chat')}</h2>
      <p className="muted small">{t('Runs your unsaved changes. Nothing is sent to WhatsApp. Steps that connect to your system do call it, with conversation "test".')}</p>
      <div className="phone">
        <div className="phone-chat" aria-live="polite">
          {!lines.length && <p className="muted small center-text">{t('Press Start to begin as a customer.')}</p>}
          {lines.map((l, i) => (
            <div key={i} className={`tc-bubble ${l.from}`}>
              <div style={{ whiteSpace: 'pre-wrap' }}>{l.text}</div>
              {l.buttons && <div className="bubble-buttons">{l.buttons.map((b) => <button key={b.id} disabled={busy || !active || i !== lines.length - 1} onClick={() => send({ kind: 'choice', id: b.id, title: b.title }, b.title)}>{b.title}</button>)}</div>}
              {l.list && <div className="bubble-buttons">{l.list.rows.map((b) => <button key={b.id} disabled={busy || !active || i !== lines.length - 1} onClick={() => send({ kind: 'choice', id: b.id, title: b.title }, b.title)}>☰ {b.title}</button>)}</div>}
              {l.form && (
                <div className="bubble-form">
                  <label className="small">{t('Form answers (JSON)')}<textarea rows={2} value={formJson} onChange={(e) => setFormJson(e.target.value)} /></label>
                  <button disabled={busy || !active} onClick={() => { try { void send({ kind: 'flow', data: JSON.parse(formJson) }, `[${l.form}] ✓`); } catch { setErr(t('That is not valid JSON.')); } }}>{l.form}</button>
                </div>
              )}
            </div>
          ))}
          <div ref={end} />
        </div>
        <form className="phone-input" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { void send({ kind: 'text', text }, text); setText(''); } }}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Type as the customer')} disabled={busy || !active} aria-label={t('Type as the customer')} />
          <button className="btn btn-small btn-primary" disabled={busy || !active}>{t('Send')}</button>
        </form>
      </div>
      <ErrorNote error={err} />
      <button className="btn" onClick={restart} disabled={busy || !flow.start}>{lines.length ? t('Start again') : t('Start')}</button>
      {state && Object.keys(state.vars).length > 0 && (
        <details open><summary>{t('Saved answers')}</summary><pre className="vars">{JSON.stringify(state.vars, null, 2)}</pre></details>
      )}
    </div>
  );
}
