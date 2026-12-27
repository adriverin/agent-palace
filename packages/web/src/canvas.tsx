import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, BaseEdge, Controls, EdgeLabelRenderer, getBezierPath, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider,
  useEdgesState, useInternalNode, useNodesState, useReactFlow, useShallow, useViewportStore,
  type CoordinateExtent, type Edge, type EdgeProps, type Node, type NodeProps, type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { isDefault } from '@acc/core/codes';
import type { Planned, Subtask } from '@acc/daemon/hub';
import { Problem, useActs, useAction, useStore } from './bits.tsx';
import { Card } from './card.tsx';
import { connection } from './connection.ts';
import { icons } from './icons.tsx';
import { area, arrange, cardSize, dropCard, dropGroup, dropNew, frame, grid, groupAt, nearestCard, roam, smallest, type Point, type Spot } from './layout.ts';
import { dependencies, isPlanned, projectOf, storedProject, taskKey, type Item, type TaskGroup } from './model.ts';
import { PlannedCard } from './next.tsx';
import { AddSubtask, SubtaskCard } from './subtasks.tsx';
import { TaskHead } from './overview.tsx';

type CardNode = Node<{ item: Item; selected: boolean }, 'card'>;
type SubtaskNode = Node<{ project: string; group: TaskGroup; card: Subtask }, 'subtask'>;
type PlanNode = Node<{ planned: Planned }, 'plan'>;
/** `over`: a card would go in here if it was dropped now. */
type FrameNode = Node<{ project: string; group: TaskGroup; over: boolean }, 'frame'>;
/** `needs` and `needed` come from a Kanvas board: the second task waits for the first one, or did. */
type AnyNode = CardNode | PlanNode | FrameNode | SubtaskNode;
/** `then`: it starts something, or `went`: it did. `stuck`: it was time, but it did not work. */
type LinkEdge = Edge<{ kind: 'copy' | 'link' | 'lead' | 'needs' | 'needed' | 'then' | 'went' | 'stuck'; onRemove: (id: string) => void; /** For a line that carries a prompt. */ onChange?: () => void }, 'link'>;
const labels = { copy: 'copy', link: '', lead: '', needs: 'waits', needed: '', then: 'then', went: '', stuck: 'did not work' };
const colours = { copy: 'var(--idle)', link: 'var(--idle)', lead: 'var(--lead)', needs: 'var(--need)', needed: 'var(--off)', then: 'var(--accent)', went: 'var(--idle)', stuck: 'var(--fail)' };
/** Between two cards that stand side by side there is only room for the line. */
const roomForLabel = 110;

const nodeTypes = {
  card: ({ data }: NodeProps<CardNode>) => (
    <>
      <Into />
      <Card {...data} />
      <From of={data.item.session.key} project={data.item.session.project} task={data.item.session.task} name={data.item.session.name || 'Untitled'} />
    </>
  ),
  subtask: ({ data }: NodeProps<SubtaskNode>) => (
    <>
      <Handle type="target" position={Position.Left} isConnectable={false} className="dependency-anchor" />
      <SubtaskCard {...data} />
      <Handle type="source" position={Position.Right} isConnectable={false} className="dependency-anchor" />
    </>
  ),
  plan: ({ data: { planned: p } }: NodeProps<PlanNode>) => <><Into /><PlannedCard planned={p} /><From of={p.key} project={p.project} task={p.task} name={p.name} /></>,
  frame: ({ data: { project, group } }: NodeProps<FrameNode>) => (
    <>
      <TaskHead project={project} group={group} />
      {group.about && group.subtasks.length > 0 && <p className="lane-goal" title={group.about}>{group.about}</p>}
      {!group.subtasks.length && !group.items.length && !group.planned.length && <Room project={project} task={group.name} about={group.about} />}
      {!group.rest && <From of={taskKey(storedProject(project), group.name)} project={storedProject(project)} name={group.name} />}
    </>
  ),
};
const Into = () => <Handle type="target" position={Position.Left} className="link-to" isConnectableStart={false} />;
/** Press it, or drag it to what comes next. */
function From({ of, project, task, name }: { of: string; project: string; task?: string; name: string }) {
  const { launch } = useActs(), plan = () => launch({ project, ...(task ? { task } : {}), after: [of] });
  return <Handle type="source" position={Position.Right} className="link-from" title="Drag to what comes next, or press to plan it" role="button" tabIndex={0} aria-label={`What comes after ${name}`} onClick={plan} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); plan(); } }}>{icons.plus}</Handle>;
}
const edgeTypes = { link: LinkLine };

/** A task that nobody works on: what it is about, and where its first agent goes. */
function Room({ project, task, about }: { project: string; task: string; about: string }) {
  const { launch, task: edit } = useActs(), of = { project: storedProject(project), name: task };
  return (
    <div className="room">
      <button className={`about nodrag ${about ? '' : 'none'}`} title={about ? 'Change it' : undefined} onClick={() => edit(of)}>{about ? <span>{about}</span> : 'Describe this task'}</button>
      <footer><AddSubtask project={project} name={task} /><button className="nodrag" onClick={() => launch({ project: of.project, task })}>{icons.addAgent}Add an agent</button></footer>
    </div>
  );
}

/** Leaves each card on the side that faces the other one. */
function LinkLine({ id, source, target, data, selected, markerEnd }: EdgeProps<LinkEdge>) {
  const from_ = useInternalNode(source), to_ = useInternalNode(target);
  if (!from_ || !to_) return null;
  const box = (n: typeof from_) => ({ ...n.internals.positionAbsolute, w: n.measured.width ?? n.width ?? cardSize.w, h: n.measured.height ?? n.height ?? cardSize.h }), a = box(from_), b = box(to_);
  const dx = b.x + b.w / 2 - a.x - a.w / 2, dy = b.y + b.h / 2 - a.y - a.h / 2, across = Math.abs(dx) / (a.w + b.w) > Math.abs(dy) / (a.h + b.h);
  const on = ({ x, y, w, h }: typeof a, side: Position) => ({ x: x + (side === Position.Left ? 0 : side === Position.Right ? w : w / 2), y: y + (side === Position.Top ? 0 : side === Position.Bottom ? h : h / 2) });
  const [from, to] = across ? (dx > 0 ? [Position.Right, Position.Left] : [Position.Left, Position.Right]) : dy > 0 ? [Position.Bottom, Position.Top] : [Position.Top, Position.Bottom];
  const start = on(a, from!), end = on(b, to!);
  const [path, x, y] = getBezierPath({ sourceX: start.x, sourceY: start.y, sourcePosition: from!, targetX: end.x, targetY: end.y, targetPosition: to! });
  return (
    <>
      <BaseEdge path={path} className={data!.kind} {...(markerEnd ? { markerEnd } : {})} />
      <EdgeLabelRenderer>
        <span className="link-label nodrag nopan" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>
          {selected ? <>{data!.onChange && <button onClick={data!.onChange}>Change</button>}<button onClick={() => data!.onRemove(id)}>Remove link</button></> : labels[data!.kind] && Math.hypot(end.x - start.x, end.y - start.y) > roomForLabel && <small>{labels[data!.kind]}</small>}
        </span>
      </EdgeLabelRenderer>
    </>
  );
}

/** Where the user was on the canvas of each project. */
const viewports = (): Record<string, Viewport> => {
  try {
    return JSON.parse(localStorage.getItem('acc-viewports') ?? '');
  } catch {
    return {};
  }
};
/** What lies over the canvas: the message bar at the bottom and, while it is open, the column at the left, as wide as `--side` in style.css. */
const bar = 84, column = 296;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const snap = (p: Point): Point => ({ x: Math.round(p.x / grid) * grid, y: Math.round(p.y / grid) * grid });
const frameId = (task: string) => `task ${task}`;
const middle = (p: Point): Point => ({ x: p.x + cardSize.w / 2, y: p.y + cardSize.h / 2 });

interface Props {
  project: string;
  /** Its agents by task. */
  groups: TaskGroup[];
  /** Orchestrators that direct agents here. They are on no task. */
  leads: Item[];
  /** All open agents are shown, so this is the moment to give new ones a lasting place. */
  complete: boolean;
  selected: string | null;
  /** The column lies over the left edge. Opening and closing it moves nothing; only what moves anyway keeps clear of it. */
  covered: boolean;
}

export const Canvas = (props: Props) => <ReactFlowProvider><Board {...props} /></ReactFlowProvider>;

function Board({ project, groups, leads, complete, selected, covered }: Props) {
  const { layout, links, sessions, planned, boards, boardTasks, tasks } = useStore(), { launch, then } = useActs();
  const { run, error } = useAction();
  const flow = useReactFlow<AnyNode, LinkEdge>();
  const start = useRef(viewports()[project]).current;
  const cover = covered ? column : 0;
  const whole = useMemo(() => ({ maxZoom: 1, padding: { top: '60px', right: '24px', bottom: '92px', left: `${cover + 24}px` } }) as const, [cover]);
  const dragged = useRef<string | null>(null);
  /** The task that would take the card which is being dragged. */
  const [over, setOver] = useState<string | null>(null);
  const [tidied, setTidied] = useState<(Spot & Point)[] | null>(null);
  /** Cards by their key, tasks without cards by their name. */
  const place = (all: (Spot & Point)[], fresh = false) => run(() => connection.call('place', {
    fresh,
    positions: all.filter((c) => !c.empty).map(({ key, x, y }) => ({ key, x, y })), tasks: all.filter((c) => c.empty).map(({ group, x, y }) => ({ project: storedProject(project), name: group, x, y })),
  }));

  // --- cards and frames ---
  const unknown = groups.find((g) => !g.name), loose = [...leads, ...unknown?.items ?? []], later = unknown?.planned ?? [], framed = groups.filter((g) => g.name);
  /** The default task, which takes what is dropped on none. There may be none yet; then its frame begins there, and the daemon makes it. */
  const rest = tasks.find((t) => projectOf(t) === project && isDefault(t))?.name ?? '\0';
  const groupOf = new Map(groups.flatMap((g) => [...g.items.map((i) => i.session.key), ...g.planned.map((p) => p.key)].map((key) => [key, g.name] as const)));
  // The last one, because what comes after several comes after that.
  const spot = (key: string, group: string): Spot => { const l = links.findLast((x) => x.kind === 'then' && x.to === key && groupOf.get(x.from) === group); return { key, group, ...(l ? { after: l.from } : {}) }; };
  const spots: Spot[] = [
    ...framed.flatMap((g): Spot[] => {
      const cards = [
        ...g.subtasks.map((c) => ({ key: c.key, group: g.name, after: c.deps.at(-1) })),
        ...g.items.map((i) => spot(i.session.key, g.name)), ...g.planned.map((p) => spot(p.key, g.name)),
      ];
      return cards.length ? cards : [{ key: frameId(g.name), group: g.name, empty: true }];
    }),
    ...loose.map((i) => spot(i.session.key, '')), ...later.map((p) => spot(p.key, '')),
  ];
  const homes = useMemo(() => new Map(tasks.flatMap((t) => (projectOf(t) === project && t.x !== undefined && t.y !== undefined ? [[t.name, { x: t.x, y: t.y }] as const] : []))), [tasks, project]);
  const shown = JSON.stringify(spots);
  const at = useMemo(() => arrange(spots, layout, homes), [shown, layout, homes]);
  const all = spots.map((s) => ({ ...s, ...at.get(s.key)! }));
  const node = (key: string, origin: Point, parent?: string) => {
    const p = at.get(key)!;
    return { id: key, ...(parent ? { parentId: parent } : {}), position: { x: p.x - origin.x, y: p.y - origin.y }, zIndex: 1, width: cardSize.w, height: cardSize.h, selectable: false, deletable: false };
  };
  const card = (item: Item, origin: Point, parent?: string): CardNode => ({ ...node(item.session.key, origin, parent), type: 'card', data: { item, selected: item.session.key === selected } });
  const plan = (p: Planned, origin: Point, parent?: string): PlanNode => ({ ...node(p.key, origin, parent), type: 'plan', data: { planned: p } });
  const frames = framed.map((group) => ({ group, ...frame(all.filter((c) => c.group === group.name)) }));
  const wanted = [
    ...frames.flatMap(({ group, ...f }): AnyNode[] => [
      { id: frameId(group.name), type: 'frame', position: { x: f.x, y: f.y }, width: f.w, height: f.h, data: { project, group, over: over === group.name }, dragHandle: '.task-head', selectable: false, deletable: false, className: `frame ${over === group.name ? 'over' : ''}` },
      ...group.subtasks.map((card): SubtaskNode => ({ ...node(card.key, f, frameId(group.name)), type: 'subtask', data: { project, group, card } })),
      ...group.items.map((i) => card(i, f, frameId(group.name))),
      ...group.planned.map((p) => plan(p, f, frameId(group.name))),
    ]),
    ...loose.map((i) => card(i, { x: 0, y: 0 })),
    ...later.map((p) => plan(p, { x: 0, y: 0 })),
  ];
  const [nodes, setNodes, onNodesChange] = useNodesState<AnyNode>(wanted);
  const sync = () => setNodes((old) => {
    const before = new Map(old.map((n) => [n.id, n]));
    // What the user is dragging stays under the pointer.
    return wanted.map((n) => ({ ...before.get(n.id), ...n, ...(n.parentId ? {} : { parentId: undefined }), ...(dragged.current === n.id ? { position: before.get(n.id)!.position } : {}) }) as AnyNode);
  });
  useEffect(sync, [groups, leads, at, selected, over]);

  const sent = useRef(new Set<string>());
  useEffect(() => {
    const fresh = complete ? all.filter((c) => !(c.empty ? homes.has(c.group) : layout.has(c.key)) && !sent.current.has(c.key)) : [];
    if (!fresh.length) return;
    for (const c of fresh) sent.current.add(c.key);
    void place(fresh, true).then(() => { for (const c of fresh) sent.current.delete(c.key); });
  }, [complete, shown, layout, homes]);

  /** Where a card that is being dragged is on the whole canvas. */
  const absolute = (n: AnyNode): Point => {
    const parent = nodes.find((x) => x.id === n.parentId)?.position ?? { x: 0, y: 0 };
    return { x: parent.x + n.position.x, y: parent.y + n.position.y };
  };
  /** Orchestrators are on no task, all others on one. */
  const taskAt = (n: AnyNode) => (leads.some((i) => i.session.key === n.id) ? '' : groupAt(middle(absolute(n)), all.find((c) => c.key === n.id)?.group ?? '', all) || rest);
  const drop = async (n: AnyNode) => {
    dragged.current = null;
    setTidied(null);
    setOver(null);
    let ok: boolean;
    if (n.type !== 'frame') {
      const now = all.find((c) => c.key === n.id);
      if (!now) return sync(); // it left while it was dragged
      const group = n.type === 'subtask' ? now.group : taskAt(n), to = dropCard(n.id, snap(absolute(n)), all, group);
      ok = group === now.group ? await place([{ ...now, ...to }]) : await run(() => connection.call('edit', { key: n.id, task: group === rest ? '' : group, at: to }));
      if (ok && group === rest && group !== now.group) show(to); // its frame can be far from where the card was let go
    } else {
      const { name } = (n.data as FrameNode['data']).group, was = wanted.find((x) => x.id === n.id)?.position;
      if (!was) return sync();
      const by = dropGroup(name, snap({ x: n.position.x - was.x, y: n.position.y - was.y }), all);
      // Cards that are hidden now move along, so that they are not left behind.
      const hidden = [...layout.values()].filter((p) => { const s = sessions.get(p.key)?.session ?? planned.get(p.key); return s && !('directs' in s && s.directs !== null) && projectOf(s) === project && s.task === name && !at.has(p.key); });
      ok = await place([...all.filter((c) => c.group === name), ...hidden.map((p) => ({ ...p, group: name }))].map((c) => ({ ...c, x: c.x + by.x, y: c.y + by.y })));
    }
    if (!ok) sync();
  };

  const tidy = async () => {
    const before = all, tidy = arrange(spots, new Map());
    if (!(await place(spots.map((s) => ({ ...s, ...tidy.get(s.key)! }))))) return;
    setTidied(before);
    void flow.fitView({ ...whole, duration: still() ? 0 : 250 });
  };

  // --- links ---
  const remove = (id: string) => { const l = links.find((x) => `${x.from} ${x.to}` === id); if (l) void run(() => connection.call('unlink', { from: l.from, to: l.to })); };
  const arrow = (kind: keyof typeof colours) => ({ type: MarkerType.ArrowClosed, width: 17, height: 17, markerUnits: 'userSpaceOnUse', color: colours[kind] });
  const prerequisites = framed.flatMap((group) => group.subtasks.flatMap((card) => card.deps.map((from) => ({
    from, to: card.key, met: group.subtasks.find((other) => other.key === from)?.state === 'done',
  }))));
  const needs = [...prerequisites, ...dependencies(new Set(at.keys()), boards, boardTasks)].map((d): LinkEdge => ({ id: `needs ${d.from} ${d.to}`, source: d.from, target: d.to, type: 'link', selectable: false, deletable: false, interactionWidth: 0, data: { kind: d.met ? 'needed' : 'needs', onRemove: () => {} }, markerEnd: arrow(d.met ? 'needed' : 'needs') }));
  /** What a line begins or ends at here: a card, or the frame of a task. */
  const nodeOf = (key: string) => (at.has(key) ? key : framed.find((g) => taskKey(storedProject(project), g.name) === key) ? frameId(key.slice(key.indexOf('\n') + 1)) : null);
  const lines = [...needs, ...links.flatMap((l): LinkEdge[] => {
    const source = nodeOf(l.from), target = nodeOf(l.to), kind = l.kind !== 'then' ? l.kind : l.doneAt ? 'went' : l.error ? 'stuck' : 'then';
    if (!source || !target) return [];
    return [{ id: `${l.from} ${l.to}`, source, target, type: 'link', data: { kind, onRemove: remove, ...(l.kind === 'then' && !l.doneAt && !isPlanned(l.to) ? { onChange: () => then({ from: l.from, to: l.to }) } : {}) }, markerEnd: arrow(kind) }];
  })];
  /** The key that goes with a node. */
  const keyOf = (id: string) => (id.startsWith('task ') ? taskKey(storedProject(project), id.slice(5)) : id);
  const connect = (from: string, to: string) => (isPlanned(to) ? void run(() => connection.call('then', { from: keyOf(from), to, now: true })) : then({ from: keyOf(from), to }));
  /** Let go over nothing: something new goes there, on the task under the pointer, or else on that of the agent before it. */
  const plant = (from: string, p: Point) => {
    const group = groupAt(p, '', all) || groupOf.get(from) || rest, to = dropNew(snap({ x: p.x, y: p.y - cardSize.h / 2 }), all, group);
    launch({ project: storedProject(project), ...(group === rest ? {} : { task: group }), after: [keyOf(from)], at: to });
  };
  const [edges, setEdges, onEdgesChange] = useEdgesState<LinkEdge>(lines);
  useEffect(() => setEdges((old) => lines.map((l) => ({ ...old.find((o) => o.id === l.id), ...l }))), [links, at, boards, boardTasks, groups]);

  // --- keeping the open agent in view ---
  const { width, height, zoom } = useViewportStore(useShallow((s) => ({ width: s.width, height: s.height, zoom: s.transform[2] })));
  /** Where the user was before the view moved to the open agent. It goes back there when that is closed. */
  const before = useRef<Viewport | null>(null);
  const reveal = (key: string) => { const p = at.get(key); if (p) show(p, key === selected); };
  function show(p: Point, returns = false) {
    const v = flow.getViewport();
    if (!width) return;
    const x = p.x * v.zoom + v.x, y = p.y * v.zoom + v.y;
    if (x >= cover && y >= 0 && x + cardSize.w * v.zoom <= width && y + cardSize.h * v.zoom <= height - (height > 400 ? bar : 0)) return;
    if (returns) before.current ??= v;
    const zoom = Math.max(v.zoom, 0.7);
    void flow.setCenter(p.x + cardSize.w / 2 - cover / 2 / zoom, p.y + cardSize.h / 2, { zoom, duration: still() ? 0 : 250 });
  }
  useEffect(() => {
    if (selected) return reveal(selected);
    if (before.current) void flow.setViewport(before.current, { duration: still() ? 0 : 250 });
    before.current = null;
  }, [selected, width, height]);
  // A task that was just made can be anywhere.
  const names = useRef(new Set(framed.map((g) => g.name)));
  useEffect(() => {
    const fresh = framed.filter((g) => !names.current.has(g.name));
    if (complete) for (const g of fresh) names.current.add(g.name);
    if (complete && fresh.length === 1) reveal(all.find((c) => c.group === fresh[0]!.name)!.key);
  }, [shown, complete, width]);
  const subtaskKeys = framed.flatMap((group) => group.subtasks.map((c) => c.key));
  const previous = useRef(new Set(subtaskKeys));
  useEffect(() => {
    const fresh = subtaskKeys.filter((key) => !previous.current.has(key));
    previous.current = new Set(subtaskKeys);
    if (complete && fresh.length === 1) reveal(fresh[0]!);
  }, [shown, complete]);
  // So can an agent that was just planned.
  const plans = useRef(new Set(planned.keys()));
  useEffect(() => {
    const fresh = [...planned.keys()].filter((k) => !plans.current.has(k) && at.has(k));
    for (const k of fresh) plans.current.add(k);
    if (fresh.length === 1) reveal(fresh[0]!);
  }, [shown, width]);

  // --- never an empty canvas ---
  const foot = height > 400 ? bar : 0;
  const extent = useMemo((): CoordinateExtent | null => (width && at.size ? roam([...at.values()], zoom, { width, height, foot }) : null), [at, width, height, zoom]);
  const least = useMemo(() => (width && at.size ? smallest([...at.values()], { width, height, padding: { x: 48 + column, y: 152 } }) : 0.2), [at, width, height]);
  /** Between cards that are far apart there can still be nothing to see. Then it moves just as far as the nearest card. */
  const settle = () => {
    const v = flow.getViewport(), near = width ? nearestCard(all, { ...v, x: v.x - cover }, { width: width - cover, height: height - foot }) : null, p = near && at.get(near);
    if (!p) return;
    const into = (from: number, size: number, room: number, first = 0) => Math.max(first + 24, Math.min(from, room - size - 24)) - from;
    void flow.setViewport({
      x: v.x + into(p.x * v.zoom + v.x, cardSize.w * v.zoom, width, cover),
      y: v.y + into(p.y * v.zoom + v.y, cardSize.h * v.zoom, height - foot), zoom: v.zoom,
    }, { duration: still() ? 0 : 250 });
  };
  const fitting = useRef(!start);
  useEffect(() => {
    if (!width) return;
    if (fitting.current) fitting.current = false; // it opens with all cards in view
    else settle();
  }, [shown, width, height]);

  return (
    <div className="board" onFocus={(e) => { const key = e.target.matches(':focus-visible') && e.target.closest('.react-flow__node')?.getAttribute('data-id'); if (key) reveal(key); }}>
      <ReactFlow
        nodes={nodes} edges={edges} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        onNodeDragStart={(_, n) => void (dragged.current = n.id)} onNodeDrag={(_, n) => { if (n.type === 'card' || n.type === 'plan') setOver(taskAt(n) || null); }} onNodeDragStop={(_, n) => void drop(n)}
        onConnect={(c) => connect(c.source, c.target)} isValidConnection={(c) => c.source !== c.target} connectOnClick={false} connectionDragThreshold={6}
        onConnectEnd={(e, c) => { if (c.isValid !== null || !c.fromNode) return; const p = 'changedTouches' in e ? e.changedTouches[0]! : e; plant(c.fromNode.id, flow.screenToFlowPosition({ x: p.clientX, y: p.clientY })); }}
        onEdgesDelete={(gone) => gone.forEach((e) => remove(e.id))} deleteKeyCode={['Backspace', 'Delete']}
        {...(start ? { defaultViewport: start } : { fitView: true })} fitViewOptions={whole} minZoom={least} maxZoom={1.5}
        onMoveStart={(e) => { if (e) before.current = null; }}
        onMoveEnd={(_, v) => { localStorage.setItem('acc-viewports', JSON.stringify({ ...viewports(), [project]: v })); settle(); }} {...(extent ? { translateExtent: extent } : {})}
        panOnScroll nodesFocusable={false} selectionKeyCode={null} multiSelectionKeyCode={null} nodeDragThreshold={4} snapToGrid snapGrid={[grid, grid]}
      >
        <Background gap={grid * 2} size={1} />
        <Controls position="top-left" orientation="horizontal" showInteractive={false} fitViewOptions={whole} />
      </ReactFlow>
      <div className="board-tools">
        {tidied ? <button onClick={() => void place(tidied).then((ok) => ok && setTidied(null))}>Undo tidy up</button> : <button onClick={() => void tidy()} disabled={!all.length}>Tidy up</button>}
        <Problem>{error}</Problem>
      </div>
    </div>
  );
}
