import { useMemo } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { Block, TimelineItem } from '../../content/types.ts';
import { RichText } from '../Term.tsx';
import { FigureCard, FigureCarousel } from './FigureBlock.tsx';
import { ConceptDiagram } from '../ConceptDiagrams.tsx';
import { HickoryOverview, HickoryQuestionCard } from '../HickoryTask.tsx';

/**
 * 教材正文 · 连续文档流
 *
 * 一个小节的块先被整理成「行」：每行 = 正文栏的一到两个块 + 至多一个侧栏条目（左或右）。
 * 行按原有顺序直接排进文档流，不再切页、不再吸附；段落、插图、卡片自然衔接，
 * 短段落与短小节靠流式排布自然填满视口。
 * 版式按 宽屏三栏 / 中屏两栏 / 窄屏单栏 三档收缩（data-cols 由阅读页按可用宽度给出）。
 */

const TASK_RE = /活动|思考|想一想|观察|归纳|任务卡/;

function delay(index: number): CSSProperties {
  return { '--reveal-delay': `${Math.min(index, 8) * 40}ms` } as CSSProperties;
}

/** 侧栏条目：全部来自正文里已有的内容，不新增知识 */
type Aside =
  | { kind: 'figure'; figureId: string }
  | { kind: 'note'; title: string; text: string }
  | { kind: 'quote'; text: string; source: string }
  | { kind: 'timeline'; items: TimelineItem[] };

type Slot = 'left' | 'right';

type Row =
  | { id: string; group: string; type: 'main'; blocks: Block[]; aside: Aside | null; slot: Slot }
  /** PPT 图文分栏：引用该图的正文与图同排、同屏 */
  | { id: string; group: string; type: 'split'; blocks: Block[]; figureId: string }
  | {
      id: string;
      group: string;
      type: 'wide';
      layout: 'wide' | 'bleed' | 'pair' | 'plate' | 'carousel';
      blocks: Block[];
      aside: Aside | null;
    }
  | { id: string; group: string; type: 'solo'; aside: Aside; slot: Slot };

/** 能作为图文分栏左侧正文的块 */
function isBodyBlock(block: Block): boolean {
  return block.kind === 'p' || block.kind === 'lead' || block.kind === 'list';
}

type FigureUnit = Extract<Block, { kind: 'figure' }>;
type Unit = { kind: 'figures'; blocks: FigureUnit[] } | { kind: 'block'; block: Block };

/** 相邻的教材插图先并成一组，再按 1 / 2 / 3 张决定跨栏、并置还是三联 */
function toUnits(blocks: Block[]): Unit[] {
  const units: Unit[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block.kind === 'figure') {
      const run: FigureUnit[] = [block];
      while (blocks[i + 1]?.kind === 'figure') {
        run.push(blocks[i + 1] as FigureUnit);
        i += 1;
      }
      units.push({ kind: 'figures', blocks: run });
    } else {
      units.push({ kind: 'block', block });
    }
  }
  return units;
}

function buildRows(blocks: Block[], allowAbsorb = true): Row[] {
  const rows: Row[] = [];
  let pending: Aside | null = null;
  let turn: Slot = 'left';
  let usedWide = false;
  let seq = 0;

  const nextId = () => `row-${(seq += 1)}`;
  const takeSlot = (): Slot => {
    const slot = turn;
    turn = turn === 'right' ? 'left' : 'right';
    return slot;
  };
  const flush = () => {
    if (!pending) return;
    rows.push({ id: nextId(), group: '', type: 'solo', aside: pending, slot: takeSlot() });
    pending = null;
  };
  /** 侧栏条目优先挂到上一行正文旁；上一行已占位时留到下一行 */
  const attach = (aside: Aside) => {
    const last = rows[rows.length - 1];
    if (last && last.type === 'main' && !last.aside) {
      last.aside = aside;
      last.slot = takeSlot();
      return;
    }
    pending = aside;
  };

  const units = toUnits(blocks);

  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i];
    if (unit.kind === 'figures') {
      const figs = unit.blocks;

      if (figs.length >= 3) {
        flush();
        rows.push({
          id: nextId(),
          group: '',
          type: 'wide',
          layout: 'plate',
          blocks: figs.slice(0, 3),
          aside: null,
        });
        const rest = figs.slice(3);
        if (rest.length >= 2) {
          rows.push({
            id: nextId(),
            group: '',
            type: 'wide',
            layout: 'pair',
            blocks: rest.slice(0, 2),
            aside: null,
          });
        } else if (rest.length === 1) {
          pending = { kind: 'figure', figureId: rest[0].figureId };
        }
        continue;
      }

      if (figs.length === 2) {
        flush();
        rows.push({ id: nextId(), group: '', type: 'wide', layout: 'pair', blocks: figs, aside: null });
        continue;
      }

      const fig = figs[0];

      /* 上一行是正文：改成左右分栏，正文和图永远同屏，图也不会单独成页 */
      const lastRow = rows[rows.length - 1];
      if (lastRow && lastRow.type === 'main' && lastRow.blocks.some(isBodyBlock)) {
        const text: Block[] = [...lastRow.blocks];
        rows.pop();
        /* 前面连续的正文、小标题也收进左栏，把图旁的空白用满（窄屏不分栏，收回正文流） */
        while (allowAbsorb && rows.length > 0) {
          const prev = rows[rows.length - 1];
          if (prev.type !== 'main') break;
          if (!prev.blocks.every((b) => b.kind === 'p' || b.kind === 'lead' || b.kind === 'heading' || b.kind === 'list')) {
            break;
          }
          text.unshift(...prev.blocks);
          rows.pop();
        }
        rows.push({
          id: lastRow.id,
          group: '',
          type: 'split',
          blocks: text,
          figureId: fig.figureId,
        });
        continue;
      }

      if (fig.span === 'bleed') {
        flush();
        rows.push({ id: nextId(), group: '', type: 'wide', layout: 'bleed', blocks: [fig], aside: null });
        continue;
      }

      if (fig.span === 'column') {
        flush();
        rows.push({ id: nextId(), group: '', type: 'main', blocks: [fig], aside: null, slot: 'right' });
        continue;
      }

      if (fig.span === 'wide' || !usedWide) {
        usedWide = true;
        rows.push({
          id: nextId(),
          group: '',
          type: 'wide',
          layout: 'wide',
          blocks: [fig],
          aside: pending,
        });
        pending = null;
        continue;
      }

      attach({ kind: 'figure', figureId: fig.figureId });
      continue;
    }

    const block = unit.block;

    if (block.kind === 'carousel' || block.kind === 'concept') {
      flush();
      rows.push({ id: nextId(), group: '', type: 'wide', layout: block.kind === 'concept' ? 'wide' : 'carousel', blocks: [block], aside: pending });
      pending = null;
      continue;
    }

    if (block.kind === 'table') {
      flush();
      rows.push({ id: nextId(), group: '', type: 'wide', layout: 'wide', blocks: [block], aside: null });
      continue;
    }

    if (block.kind === 'hickory-overview' || block.kind === 'hickory-question') {
      flush();
      rows.push({ id: nextId(), group: '', type: 'wide', layout: 'wide', blocks: [block], aside: null });
      continue;
    }

    /* 术语说明 / 思考题 / 活动卡 / 引文卡 / 发展阶段都按普通正文块排版 */
    const aside = pending;
    pending = null;

    /* 长列表按条目拆成几行：单栏窄屏里一条长列表会占满整屏，拆开后可与配图同屏 */
    if (block.kind === 'list' && block.items.length > 4) {
      const parts: string[][] = [];
      for (let s = 0; s < block.items.length; s += 4) parts.push(block.items.slice(s, s + 4));
      /* 避免最后只剩一条：从上一段挪一条过来，保持 3 + 2 */
      if (parts.length > 1 && parts[parts.length - 1].length === 1 && parts[parts.length - 2].length === 4) {
        parts[parts.length - 1].unshift(parts[parts.length - 2].pop() as string);
      }
      let offset = 0;
      parts.forEach((items, n) => {
        rows.push({
          id: nextId(),
          group: '',
          type: 'main',
          blocks: [
            { kind: 'list', items, ordered: block.ordered, start: block.ordered ? offset + 1 : undefined },
          ],
          aside: n === 0 ? aside : null,
          slot: n === 0 && aside ? takeSlot() : 'right',
        });
        offset += items.length;
      });
      continue;
    }

    // 标题始终带住下面第一段正文，避免标题单独落在页尾
    const group: Block[] = [block];
    if (block.kind === 'heading') {
      const next = units[i + 1];
      if (next && next.kind === 'block' && (next.block.kind === 'p' || next.block.kind === 'lead')) {
        group.push(next.block);
        i += 1;
      }
    }

    rows.push({
      id: nextId(),
      group: '',
      type: 'main',
      blocks: group,
      aside,
      slot: aside ? takeSlot() : 'right',
    });
  }

  flush();
  return rows;
}



/* ------------------------------ 块 ------------------------------ */

function NoteBlock({ title, text, aside }: { title: string; text: string; aside?: boolean }) {
  const task = TASK_RE.test(title);
  return (
    <aside className={`flow-note reveal${task ? ' is-task' : ''}${aside ? ' is-aside' : ''}`}>
      <span className="flow-note-label">{title}</span>
      <p>
        <RichText text={text} />
      </p>
    </aside>
  );
}

function DialogueBlock({
  speaker,
  role,
  lines,
}: {
  speaker: string;
  role?: string;
  lines: string[];
}) {
  return (
    <aside className="flow-dialogue reveal">
      <header className="flow-dialogue-head">
        <span className="flow-dialogue-avatar" aria-hidden="true">
          {speaker.slice(0, 1)}
        </span>
        <span className="flow-dialogue-who">
          <span className="flow-dialogue-name">{speaker}</span>
          {role && <span className="flow-dialogue-role">{role}</span>}
        </span>
        <span className="flow-dialogue-tag">NPC 追问</span>
      </header>
      <div className="flow-dialogue-lines">
        {lines.map((line, i) => (
          <p key={i} className="flow-dialogue-line">
            <RichText text={line} />
          </p>
        ))}
      </div>
    </aside>
  );
}

function QuoteBlock({ text, source, aside }: { text: string; source: string; aside?: boolean }) {
  return (
    <figure className={`flow-quote reveal${aside ? ' is-aside' : ''}`}>
      <span className="flow-quote-tag">教材原文</span>
      <blockquote>
        <RichText text={text} />
      </blockquote>
      <cite>{source}</cite>
    </figure>
  );
}

function Timeline({ items }: { items: TimelineItem[] }) {
  return (
    <ol className="flow-timeline reveal">
      {items.map((item, i) => (
        <li key={`${item.time}-${i}`}>
          <span className="flow-timeline-time">{item.time}</span>
          <span className="flow-timeline-title">{item.title}</span>
          {item.text && (
            <p className="flow-timeline-text">
              <RichText text={item.text} />
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

function AsideView({ aside }: { aside: Aside }) {
  switch (aside.kind) {
    case 'figure':
      return <FigureCard figureId={aside.figureId} variant="side" />;
    case 'note':
      return <NoteBlock title={aside.title} text={aside.text} aside />;
    case 'quote':
      return <QuoteBlock text={aside.text} source={aside.source} aside />;
    case 'timeline':
      return (
        <div className="flow-aside-card">
          <span className="flow-aside-label">发展阶段</span>
          <Timeline items={aside.items} />
        </div>
      );
    default:
      return null;
  }
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case 'lead':
      return (
        <p className="flow-lead">
          <RichText text={block.text} />
        </p>
      );
    case 'heading':
      return (
        <h4 className="flow-subheading">
          <RichText text={block.text} />
        </h4>
      );
    case 'p':
      return (
        <p className="flow-p">
          <RichText text={block.text} />
        </p>
      );
    case 'quote':
      return <QuoteBlock text={block.text} source={block.source} />;
    case 'list':
      return block.ordered ? (
        <ol
          className="flow-list is-ordered"
          start={block.start ?? 1}
          style={block.start && block.start > 1 ? { counterReset: `flow-item ${block.start - 1}` } : undefined}
        >
          {block.items.map((item, n) => (
            <li key={n}>
              <RichText text={item} />
            </li>
          ))}
        </ol>
      ) : (
        <ul className="flow-list">
          {block.items.map((item, n) => (
            <li key={n}>
              <RichText text={item} />
            </li>
          ))}
        </ul>
      );
    case 'figure':
      return <FigureCard figureId={block.figureId} variant="main" />;
    case 'concept':
      return <ConceptDiagram conceptId={block.conceptId} />;
    case 'carousel':
      return <FigureCarousel figureIds={block.figureIds} />;
    case 'note':
      return <NoteBlock title={block.title} text={block.text} />;
    case 'dialogue':
      return <DialogueBlock speaker={block.speaker} role={block.role} lines={block.lines} />;
    case 'hickory-overview':
      return <HickoryOverview />;
    case 'hickory-question':
      return <HickoryQuestionCard questionId={block.questionId} />;
    case 'timeline':
      return <Timeline items={block.items} />;
    case 'table':
      return (
        <div className="flow-table-wrap">
          <table>
            <thead>
              <tr>
                {block.head.map((h, n) => (
                  <th key={n}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c}>
                      <RichText text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return null;
  }
}

/* ------------------------------ 行 ------------------------------ */

function WideBody({ row }: { row: Extract<Row, { type: 'wide' }> }) {
  const only = row.blocks[0];

  if (row.layout === 'carousel' && only.kind === 'carousel') {
    return <FigureCarousel figureIds={only.figureIds} />;
  }

  if (row.layout === 'pair') {
    return (
      <div className="flow-pair">
        {row.blocks.map((block) =>
          block.kind === 'figure' ? (
            <FigureCard key={block.figureId} figureId={block.figureId} variant="plate" />
          ) : null,
        )}
      </div>
    );
  }

  if (row.layout === 'plate') {
    return (
      <div className="flow-plate">
        {row.blocks.map((block) =>
          block.kind === 'figure' ? (
            <FigureCard key={block.figureId} figureId={block.figureId} variant="plate" />
          ) : null,
        )}
      </div>
    );
  }

  if (only.kind === 'figure') {
    return (
      <FigureCard
        figureId={only.figureId}
        variant={row.layout === 'bleed' ? 'bleed' : 'wide'}
      />
    );
  }

  return <BlockView block={only} />;
}

function RowView({ row, index }: { row: Row; index: number }) {
  const style = delay(index);

  if (row.type === 'split') {
    return (
      <div className="flow-row is-split reveal" data-k="split" style={style} data-row={row.id} data-group={row.group}>
        <div className="flow-split-text">
          {row.blocks.map((block, n) => (
            <BlockView key={n} block={block} />
          ))}
        </div>
        <div className="flow-split-figure">
          <FigureCard figureId={row.figureId} variant="split" />
        </div>
      </div>
    );
  }

  if (row.type === 'solo') {
    return (
      <div className="flow-row is-solo reveal" style={style} data-row={row.id}>
        <aside className={`flow-col-side is-${row.slot}`}>
          <AsideView aside={row.aside} />
        </aside>
      </div>
    );
  }

  if (row.type === 'wide') {
    return (
      <div
        className={`flow-row is-${row.layout}${row.aside ? ' has-aside' : ''} reveal`}
        data-k={row.layout}
        style={style}
        data-row={row.id}
        data-group={row.group}
      >
        <div className="flow-col-wide">
          <WideBody row={row} />
        </div>
        {row.aside && (
          <aside className="flow-col-side is-left">
            <AsideView aside={row.aside} />
          </aside>
        )}
      </div>
    );
  }

  return (
    <div
      className={`flow-row${row.aside ? ' has-aside' : ''} reveal`}
      data-k={row.blocks[0].kind}
      style={style}
      data-row={row.id}
      data-group={row.group}
    >
      <div className="flow-col-main">
        {row.blocks.map((block, n) => (
          <BlockView key={n} block={block} />
        ))}
      </div>
      {row.aside && (
        <aside className={`flow-col-side is-${row.slot}`}>
          <AsideView aside={row.aside} />
        </aside>
      )}
    </div>
  );
}

interface BlocksProps {
  blocks: Block[];
  /** 小节标题，排在导语之前，随正文连续流动 */
  head?: ReactNode;
  cols?: 1 | 2 | 3;
}

export function Blocks({ blocks, head, cols = 3 }: BlocksProps) {
  const rows = useMemo(() => buildRows(blocks, cols > 1), [blocks, cols]);

  let index = 0;

  return (
    <div className="flow-body">
      {head}
      {rows.map((row) => (
        <RowView key={row.id} row={row} index={index++} />
      ))}
    </div>
  );
}
