/**
 * 矢量标注设置面板（标注符号系统）
 *
 * 入口：地图管理器中「矢量图层」行右键 / 触摸长按 / ⋯ → 标注设置。
 * 能力：
 * - 字段标注：选择矢量图层字段，按模板实时提取数值生成标注（要素增删/属性变更自动同步）
 * - 标注符号：放置位置（上/下/左/右/居中）+ 像素偏移 + 大小（缩放）+ 字号 + 颜色 + 描边 + 旋转 + 透明度 + 字体
 * - 手工放置标注：输入文字 → 在地图上单击落点（可连续放置；“取消拾取”/右键/Esc 退出）
 * - 管理：定位 / 显隐 / 改字 / 删除
 */
import { useMemo, useState } from 'react';
import FloatingPanel, { type PanelBounds } from './FloatingPanel';
import { ThemedIcon } from '../ui/FlatIcon';
import type {
  Layer,
  LayerLabel,
  LayerLabelStyle,
  LayerLabelConfig,
  LabelPlacement,
} from '../types';
import { createLabelConfig } from '../types';

interface Props {
  layer: Layer;
  /** 已导入的字体族名（来自持久化） */
  importedFonts: string[];
  onAddLabel: (label: LayerLabel) => void;
  onUpdateLabel: (labelId: string, patch: Partial<LayerLabel>) => void;
  onRemoveLabel: (labelId: string) => void;
  /** 进入地图点选落点模式 */
  onStartPlace: (text: string, style: LayerLabelStyle) => void;
  /** 更新字段自动标注配置（实时驱动地图） */
  onUpdateConfig: (config: LayerLabelConfig) => void;
  /** 定位到某条标注 */
  onFocusLabel: (label: LayerLabel) => void;
  onImportFont: (file: File, family: string) => void;
  onClose: () => void;
  zIndex?: number;
  onInteract?: () => void;
  onBoundsChange?: (b: PanelBounds) => void;
  onDragEnd?: (b: PanelBounds) => void;
}

const SYSTEM_FONTS: { family: string; label: string }[] = [
  { family: 'Microsoft YaHei, PingFang SC, sans-serif', label: '微软雅黑' },
  { family: 'SimHei, Heiti SC, sans-serif', label: '黑体' },
  { family: 'SimSun, Songti SC, serif', label: '宋体' },
  { family: 'KaiTi, Kaiti SC, serif', label: '楷体' },
  { family: 'Arial, sans-serif', label: 'Arial' },
  { family: 'Times New Roman, serif', label: 'Times New Roman' },
];

const PLACEMENTS: { value: LabelPlacement; label: string }[] = [
  { value: 'top', label: '上' },
  { value: 'bottom', label: '下' },
  { value: 'left', label: '左' },
  { value: 'right', label: '右' },
  { value: 'center', label: '居中' },
];

/** 可选字段（排除内部字段） */
function labelableFields(layer: Layer): string[] {
  const keys = new Set<string>();
  layer.features.slice(0, 50).forEach((f) => {
    Object.keys((f.properties ?? {}) as Record<string, unknown>).forEach((k) => {
      if (['id', 'subLayerId', 'layerId', 'mapId', 'symbolOverride', 'pointStyle'].includes(k)) return;
      const v = (f.properties as Record<string, unknown>)[k];
      if (v !== null && v !== undefined && typeof v !== 'object') keys.add(k);
    });
  });
  return [...keys];
}

/** 数值字段集合（字段下拉中优先展示） */
function numericFieldSet(layer: Layer): Set<string> {
  const keys = new Set<string>();
  layer.features.slice(0, 50).forEach((f) => {
    Object.entries((f.properties ?? {}) as Record<string, unknown>).forEach(([k, v]) => {
      if (typeof v === 'number' && Number.isFinite(v)) keys.add(k);
    });
  });
  return keys;
}

/** 字段值 → 标注文本（数值最多保留 3 位小数） */
function formatValue(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    return Number.isInteger(raw) ? String(raw) : String(Math.round(raw * 1000) / 1000);
  }
  if (typeof raw === 'object') return null;
  return String(raw);
}

/** 套用模板：{value} → 字段值，{field} → 字段名 */
function applyTemplate(template: string, value: string, field: string): string {
  const tpl = template && template.trim() ? template : '{value}';
  return tpl.replace(/\{value\}/g, value).replace(/\{field\}/g, field);
}

/** 预览/地图共用的放置位置偏移 */
function placementTransform(placement: LabelPlacement, dx: number, dy: number): string {
  switch (placement) {
    case 'top':
      return `translate(calc(-50% + ${dx}px), calc(-100% + ${dy - 4}px))`;
    case 'bottom':
      return `translate(calc(-50% + ${dx}px), calc(0% + ${dy + 4}px))`;
    case 'left':
      return `translate(calc(-100% + ${dx - 4}px), calc(-50% + ${dy}px))`;
    case 'right':
      return `translate(calc(0% + ${dx + 4}px), calc(-50% + ${dy}px))`;
    default:
      return `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }
}

export default function LabelPanel({
  layer,
  importedFonts,
  onAddLabel,
  onUpdateLabel,
  onRemoveLabel,
  onStartPlace,
  onUpdateConfig,
  onFocusLabel,
  onImportFont,
  onClose,
  zIndex = 1700,
  onInteract,
  onBoundsChange,
  onDragEnd,
}: Props) {
  const labels = layer.labels ?? [];
  const [text, setText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  const fields = useMemo(() => labelableFields(layer), [layer.id, layer.features.length]);
  const numericFields = useMemo(() => numericFieldSet(layer), [layer.id, layer.features.length]);
  const fontChoices = useMemo(
    () => [
      ...SYSTEM_FONTS,
      ...importedFonts.map((f) => ({ family: `"${f}", sans-serif`, label: f })),
    ],
    [importedFonts]
  );

  // 配置（未配置时用默认值兜底，编辑后即写入图层）
  const config: LayerLabelConfig = useMemo(
    () => layer.labelConfig ?? createLabelConfig(fields[0] ?? ''),
    [layer.labelConfig, fields]
  );
  const cfgStyle = config.style;

  const patchConfig = (patch: Partial<LayerLabelConfig>) => onUpdateConfig({ ...config, ...patch });
  const patchCfgStyle = (patch: Partial<LayerLabelStyle>) =>
    onUpdateConfig({ ...config, style: { ...cfgStyle, ...patch } });

  // 预览用的样例值（取该字段第一个有效值）
  const sampleValue = useMemo(() => {
    if (!config.field) return '1280';
    for (const f of layer.features) {
      const v = formatValue((f.properties as Record<string, unknown> | undefined)?.[config.field]);
      if (v !== null) return v;
    }
    return '1280';
  }, [layer.features, config.field]);

  /** 该字段可生成标注的要素数量 */
  const labelableCount = useMemo(() => {
    if (!config.field) return 0;
    let n = 0;
    for (const f of layer.features) {
      if (formatValue((f.properties as Record<string, unknown> | undefined)?.[config.field]) !== null) n += 1;
    }
    return n;
  }, [layer.features, config.field]);

  const previewText = applyTemplate(config.template, sampleValue, config.field || '字段');
  const previewFontSize = Math.max(6, cfgStyle.fontSize * config.sizeScale);
  const cfgDx = cfgStyle.offset?.[0] ?? 0;
  const cfgDy = cfgStyle.offset?.[1] ?? 0;

  const body = (
    <div className="p-3 space-y-3 text-xs max-h-[calc(100vh-200px)] overflow-y-auto">
      {/* ① 标注字段：自动提取数值 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-on-surface-variant">① 标注字段（自动提取数值）</div>
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => patchConfig({ enabled: e.target.checked })}
            />
            <span className={config.enabled ? 'text-primary' : 'text-on-surface-variant'}>启用</span>
          </label>
        </div>
        <div className="flex gap-1">
          <select
            value={config.field}
            onChange={(e) => patchConfig({ field: e.target.value, enabled: e.target.value ? true : false })}
            className="flex-1 min-w-0 px-2 py-1 border border-outline-variant rounded bg-surface"
          >
            <option value="">选择字段…</option>
            {fields.map((f) => (
              <option key={f} value={f}>
                {f}
                {numericFields.has(f) ? '（数值）' : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <div className="flex items-center gap-1">
            <span className="text-on-surface-variant whitespace-nowrap">模板</span>
            <input
              value={config.template}
              onChange={(e) => patchConfig({ template: e.target.value })}
              placeholder="{value}"
              className="flex-1 min-w-0 px-2 py-1 border border-outline-variant rounded font-mono"
              title="{value} = 字段值，{field} = 字段名"
            />
          </div>
          <div className="flex gap-1 mt-1 flex-wrap">
            {['{value}', '{value} m', '{field}: {value}'].map((t) => (
              <button
                key={t}
                className="px-1.5 py-0.5 rounded border border-outline-variant text-[10px] text-on-surface-variant hover:border-primary hover:text-primary"
                onClick={() => patchConfig({ template: t })}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        <div className="text-[10px] text-on-surface-variant">
          {config.field
            ? `字段「${config.field}」共有 ${labelableCount} / ${layer.features.length} 个要素可标注`
            : '先选择字段，标注即可按符号自动生成'}
        </div>
      </div>

      {/* ② 放置位置 */}
      <div className="border-t border-outline-variant pt-2 space-y-2">
        <div className="text-on-surface-variant">② 放置位置（相对符号）</div>
        <div className="flex gap-1">
          {PLACEMENTS.map((p) => (
            <button
              key={p.value}
              onClick={() => patchConfig({ placement: p.value })}
              className={`flex-1 px-1 py-1 rounded border text-[11px] ${
                config.placement === p.value
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-surface border-outline-variant text-on-surface-variant hover:border-primary'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-on-surface-variant">偏移</span>
          <input
            type="number"
            value={cfgDx}
            step={1}
            onChange={(e) => patchCfgStyle({ offset: [Number(e.target.value) || 0, cfgDy] })}
            className="w-16 px-1 py-0.5 border border-outline-variant rounded"
            title="水平偏移（px，右正）"
          />
          <input
            type="number"
            value={cfgDy}
            step={1}
            onChange={(e) => patchCfgStyle({ offset: [cfgDx, Number(e.target.value) || 0] })}
            className="w-16 px-1 py-0.5 border border-outline-variant rounded"
            title="垂直偏移（px，下正）"
          />
          <span className="text-[10px] text-on-surface-variant">px（右正 / 下正）</span>
        </div>
      </div>

      {/* ③ 标注样式 */}
      <div className="border-t border-outline-variant pt-2 space-y-2">
        <div className="text-on-surface-variant">③ 标注样式</div>
        <label className="flex items-center gap-2">
          <span className="w-14 text-on-surface-variant">字体</span>
          <select
            value={cfgStyle.fontFamily}
            onChange={(e) => patchCfgStyle({ fontFamily: e.target.value })}
            className="flex-1 px-2 py-1 border border-outline-variant rounded bg-surface"
          >
            {fontChoices.map((f) => (
              <option key={f.family} value={f.family}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-2">
          <span className="w-14 text-on-surface-variant">大小</span>
          <input
            type="range"
            min={0.5}
            max={2.5}
            step={0.05}
            value={config.sizeScale}
            onChange={(e) => patchConfig({ sizeScale: Number(e.target.value) })}
            className="flex-1"
            title="字号缩放倍率"
          />
          <span className="w-10 text-right text-on-surface-variant">{config.sizeScale.toFixed(2)}×</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-14 text-on-surface-variant">字号</span>
          <input
            type="range"
            min={8}
            max={48}
            value={cfgStyle.fontSize}
            onChange={(e) => patchCfgStyle({ fontSize: Number(e.target.value) })}
            className="flex-1"
          />
          <span className="w-8 text-right text-on-surface-variant">{cfgStyle.fontSize}px</span>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={cfgStyle.bold}
              onChange={(e) => patchCfgStyle({ bold: e.target.checked })}
            />
            <span>加粗</span>
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={cfgStyle.italic}
              onChange={(e) => patchCfgStyle({ italic: e.target.checked })}
            />
            <span>斜体</span>
          </label>
          <label className="flex items-center gap-1 ml-auto">
            <span>颜色</span>
            <input
              type="color"
              value={cfgStyle.color}
              onChange={(e) => patchCfgStyle({ color: e.target.value })}
              className="w-6 h-5 p-0 border border-outline-variant rounded cursor-pointer"
            />
          </label>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-14 text-on-surface-variant">描边</span>
          <input
            type="color"
            value={cfgStyle.haloColor || '#000000'}
            onChange={(e) => patchCfgStyle({ haloColor: e.target.value })}
            className="w-6 h-5 p-0 border border-outline-variant rounded cursor-pointer"
            title="描边（光晕）颜色"
          />
          <input
            type="range"
            min={0}
            max={6}
            step={0.5}
            value={cfgStyle.haloWidth}
            onChange={(e) => patchCfgStyle({ haloWidth: Number(e.target.value) })}
            className="flex-1"
            title="描边宽度（0 = 不描边）"
          />
          <span className="w-8 text-right text-on-surface-variant">{cfgStyle.haloWidth}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-14 text-on-surface-variant">旋转</span>
          <input
            type="range"
            min={-180}
            max={180}
            value={cfgStyle.rotation}
            onChange={(e) => patchCfgStyle({ rotation: Number(e.target.value) })}
            className="flex-1"
          />
          <span className="w-10 text-right text-on-surface-variant">{cfgStyle.rotation}°</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-14 text-on-surface-variant">透明</span>
          <input
            type="range"
            min={20}
            max={100}
            value={Math.round(cfgStyle.opacity * 100)}
            onChange={(e) => patchCfgStyle({ opacity: Number(e.target.value) / 100 })}
            className="flex-1"
          />
          <span className="w-8 text-right text-on-surface-variant">{Math.round(cfgStyle.opacity * 100)}%</span>
        </div>

        {/* 预览：模拟一个符号 + 按位置摆放的标注 */}
        <div className="relative h-24 rounded bg-surface-container-highest overflow-hidden">
          <div className="absolute left-1/2 top-1/2 w-2.5 h-2.5 rounded-full bg-primary -translate-x-1/2 -translate-y-1/2" />
          <span
            className="absolute left-1/2 top-1/2 whitespace-nowrap"
            style={{
              fontFamily: cfgStyle.fontFamily,
              fontSize: previewFontSize,
              fontWeight: cfgStyle.bold ? 700 : 400,
              fontStyle: cfgStyle.italic ? 'italic' : 'normal',
              color: cfgStyle.color,
              opacity: cfgStyle.opacity,
              textShadow:
                cfgStyle.haloWidth > 0 && cfgStyle.haloColor
                  ? `0 0 ${cfgStyle.haloWidth}px ${cfgStyle.haloColor}, 0 0 ${cfgStyle.haloWidth * 1.4}px ${cfgStyle.haloColor}`
                  : 'none',
              transform: `${placementTransform(config.placement, cfgDx, cfgDy)} rotate(${cfgStyle.rotation}deg)`,
              transformOrigin: 'center',
            }}
          >
            {previewText}
          </span>
        </div>
      </div>

      {/* ④ 手工放置 */}
      <div className="border-t border-outline-variant pt-2">
        <div className="text-on-surface-variant mb-1">④ 手工放置标注</div>
        <div className="flex gap-1">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="输入标注文字，如 1280m"
            className="flex-1 min-w-0 px-2 py-1 border border-outline-variant rounded"
          />
          <button
            className="px-2 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40 whitespace-nowrap"
            disabled={!text.trim()}
            onClick={() => {
              onStartPlace(text.trim(), { ...cfgStyle });
              setText('');
            }}
            title="依次单击地图放置（可连续）；点“取消拾取”、右键或按 Esc 结束"
          >
            <ThemedIcon name="pin" emoji="🏷" size={12} className="inline-block align-[-1px] mr-1" />
            去地图放置
          </button>
        </div>
      </div>

      {/* 字体导入 */}
      <div className="border-t border-outline-variant pt-2">
        <div className="text-on-surface-variant mb-1">导入字体（持久保存，仅存本机浏览器）</div>
        <label className="inline-flex items-center gap-1 px-2 py-1 rounded bg-surface-container-high hover:bg-surface-container-highest text-on-surface cursor-pointer">
          <span>＋ 选择字体文件</span>
          <input
            type="file"
            accept=".ttf,.otf,.woff,.woff2"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const family = file.name.replace(/\.[^.]+$/, '') || '自定义字体';
              onImportFont(file, family);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {/* 标注管理 */}
      <div className="border-t border-outline-variant pt-2">
        <div className="text-on-surface-variant mb-1">已放置标注（{labels.length}）</div>
        {labels.length === 0 ? (
          <div className="text-[11px] text-on-surface-variant">
            还没有手工标注。选择字段并启用后，标注会按要素符号自动生成。
          </div>
        ) : (
          <div className="space-y-1">
            {labels.map((lb) => (
              <div key={lb.id} className="flex items-center gap-1 rounded border border-outline-variant px-1.5 py-1">
                {editingId === lb.id ? (
                  <>
                    <input
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      className="flex-1 min-w-0 px-1 py-0.5 border border-outline-variant rounded"
                      autoFocus
                    />
                    <button
                      className="px-1 text-success"
                      onClick={() => {
                        onUpdateLabel(lb.id, { text: editingText.trim() || lb.text });
                        setEditingId(null);
                      }}
                    >
                      <ThemedIcon name="check" emoji="✓" size={12} />
                    </button>
                    <button className="px-1 text-on-surface-variant" onClick={() => setEditingId(null)}>
                      <ThemedIcon name="close" emoji="×" size={12} />
                    </button>
                  </>
                ) : (
                  <>
                    <span className="flex-1 min-w-0 truncate" title={`${lb.text} · ${lb.source === 'auto' ? '自动' : '手工'}`}>
                      {lb.text}
                    </span>
                    <button className="px-1 text-on-surface-variant hover:text-primary" title="定位" onClick={() => onFocusLabel(lb)}>
                      <ThemedIcon name="target" emoji="⊕" size={12} />
                    </button>
                    <button
                      className="px-1 text-on-surface-variant hover:text-primary"
                      title={lb.visible ? '隐藏' : '显示'}
                      onClick={() => onUpdateLabel(lb.id, { visible: !lb.visible })}
                    >
                      <ThemedIcon name={lb.visible ? 'eye' : 'eye-off'} emoji={lb.visible ? '◉' : '○'} size={12} />
                    </button>
                    <button
                      className="px-1 text-on-surface-variant hover:text-primary"
                      title="修改文字"
                      onClick={() => {
                        setEditingId(lb.id);
                        setEditingText(lb.text);
                      }}
                    >
                      <ThemedIcon name="draw" emoji="✎" size={12} />
                    </button>
                    <button
                      className="px-1 text-error hover:text-error/80"
                      title="删除"
                      onClick={() => onRemoveLabel(lb.id)}
                    >
                      <ThemedIcon name="close" emoji="×" size={12} />
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="text-[10px] text-on-surface-variant pt-1 border-t border-outline-variant">
        字段标注随图层实时更新；手工标注随图层名持久化，重新加载同名同类型图层时自动恢复。
      </div>
    </div>
  );

  return (
    <FloatingPanel
      title={`标注符号系统 · ${layer.name}`}
      icon="🏷"
      initialPosition={{ x: 420, y: 110 }}
      initialSize={{ width: 360, height: 640 }}
      minWidth={300}
      minHeight={320}
      zIndex={zIndex}
      onClose={onClose}
      onInteract={onInteract}
      onBoundsChange={onBoundsChange}
      onDragEnd={onDragEnd}
      bodyClassName="bg-surface-container"
    >
      {body}
    </FloatingPanel>
  );
}
