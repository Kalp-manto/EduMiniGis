/**
 * 我的数据库：用户自建示例数据库的浏览 / 编辑面板。
 *
 * - 数据保存在浏览器 IndexedDB（见 utils/sampleLibraryStore）；
 * - 支持新建、改名/改描述、删除数据库，以及向库中追加本地文件；
 * - 条目通过临时 Blob URL 交给示例数据加载器，进入地图后与内置示例行为一致。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ThemedIcon } from '../ui/FlatIcon';
import type { SampleDataset } from './SampleDataModal';
import {
  addItems,
  createDatabase,
  deleteDatabase,
  listDatabases,
  readItemFile,
  removeItem,
  updateDatabase,
  type RegionLevel,
  type RegionTag,
  type SampleLibraryDatabase,
  type SampleLibraryItemMeta,
} from '../utils/sampleLibraryStore';

interface SampleLibraryPanelProps {
  onLoadItem: (item: SampleDataset) => void;
  /** 本地库发生增删改后通知父级刷新艺术索引计数 */
  onChanged?: () => void;
}

const REGION_LEVEL_LABEL: Record<RegionLevel, string> = {
  province: '省',
  city: '市',
  county: '区县',
};

function iconFor(category: string): string {
  if (category === '本地栅格') return '🗻';
  if (category === '本地矢量') return '🧩';
  return '📄';
}

function formatSize(sizeKB: number): string {
  if (!Number.isFinite(sizeKB) || sizeKB <= 0) return '0 KB';
  return sizeKB >= 1024 ? `${(sizeKB / 1024).toFixed(2)} MB` : `${sizeKB.toFixed(1)} KB`;
}

function Spinner({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 text-xs text-on-surface-variant">
      <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-outline border-t-transparent" />
      {label}
    </div>
  );
}

function EmptyState({ title, description }: { title: string; description?: string }) {
  return (
    <div className="rounded-lg border border-dashed border-outline-variant bg-surface-container-low px-3 py-4">
      <p className="text-sm font-medium text-on-surface">{title}</p>
      {description && (
        <p className="mt-1 text-xs leading-relaxed text-on-surface-variant">{description}</p>
      )}
    </div>
  );
}

export default function SampleLibraryPanel({ onLoadItem, onChanged }: SampleLibraryPanelProps) {
  const [databases, setDatabases] = useState<SampleLibraryDatabase[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loadingItemId, setLoadingItemId] = useState<string | null>(null);

  // 添加数据表单：文件 + 地区分类标签（纯文本名称 + 行政区代码）
  const [addingToId, setAddingToId] = useState<string | null>(null);
  const [addFiles, setAddFiles] = useState<File[]>([]);
  const [addLevel, setAddLevel] = useState<RegionLevel | ''>('');
  const [addRegionName, setAddRegionName] = useState('');
  const [addRegionCode, setAddRegionCode] = useState('');

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const next = await listDatabases();
      setDatabases(next);
    } catch (err) {
      setDatabases([]);
      setError(err instanceof Error ? err.message : '读取本地数据库失败。');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const notifyChanged = useCallback(() => {
    onChanged?.();
  }, [onChanged]);

  const totalItems = useMemo(
    () => (databases ?? []).reduce((sum, database) => sum + database.items.length, 0),
    [databases],
  );

  const handleCreate = async () => {
    const name = newName.trim();
    if (!name) {
      setError('请先填写数据库名称。');
      return;
    }
    setBusy(true);
    try {
      const created = await createDatabase(name, newDescription.trim());
      setCreating(false);
      setNewName('');
      setNewDescription('');
      setExpandedId(created.id);
      await refresh();
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '新建数据库失败。');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (database: SampleLibraryDatabase) => {
    setEditingId(database.id);
    setEditName(database.name);
    setEditDescription(database.description);
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    const name = editName.trim();
    if (!name) {
      setError('数据库名称不能为空。');
      return;
    }
    setBusy(true);
    try {
      await updateDatabase(editingId, { name, description: editDescription.trim() });
      setEditingId(null);
      await refresh();
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存数据库信息失败。');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDatabase = async (database: SampleLibraryDatabase) => {
    if (!confirm(`确定删除数据库「${database.name}」及其中的 ${database.items.length} 条数据吗？`)) {
      return;
    }
    setBusy(true);
    try {
      await deleteDatabase(database.id);
      if (expandedId === database.id) setExpandedId(null);
      await refresh();
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除数据库失败。');
    } finally {
      setBusy(false);
    }
  };

  const resetAddForm = () => {
    setAddingToId(null);
    setAddFiles([]);
    setAddLevel('');
    setAddRegionName('');
    setAddRegionCode('');
  };

  const startAdd = (databaseId: string) => {
    setAddingToId(databaseId);
    setAddFiles([]);
    setAddLevel('');
    setAddRegionName('');
    setAddRegionCode('');
    setError(null);
  };

  const handleSaveAdd = async (databaseId: string) => {
    if (addFiles.length === 0) {
      setError('请先选择要导入的本地文件。');
      return;
    }
    const regionName = addRegionName.trim();
    if (addLevel && !regionName) {
      setError('已选择地区层级，请填写地区名称（可自定义文本）。');
      return;
    }
    const regionTags: RegionTag[] =
      addLevel && regionName
        ? [{ level: addLevel, name: regionName, code: addRegionCode.trim() }]
        : [];
    setBusy(true);
    try {
      await addItems(databaseId, addFiles, regionTags);
      setExpandedId(databaseId);
      resetAddForm();
      await refresh();
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '向数据库添加数据失败。');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveItem = async (databaseId: string, item: SampleLibraryItemMeta) => {
    if (!confirm(`确定从数据库中移除「${item.name}」吗？`)) return;
    setBusy(true);
    try {
      await removeItem(databaseId, item.id);
      await refresh();
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '移除数据项失败。');
    } finally {
      setBusy(false);
    }
  };

  const handleLoad = async (
    database: SampleLibraryDatabase,
    item: SampleLibraryItemMeta,
  ) => {
    setLoadingItemId(item.id);
    setError(null);
    try {
      const file = await readItemFile(database.id, item.id);
      const url = URL.createObjectURL(file);
      onLoadItem({
        id: item.id,
        name: item.name,
        category: item.category,
        icon: iconFor(item.category),
        format: item.format,
        sizeKB: item.sizeKB,
        description: item.description,
        fields: item.fields,
        url,
        filename: item.filename,
        source: `本地数据库「${database.name}」`,
      });
      // 地图加载器会立即 fetch；保留足够时间后释放临时 URL
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取本地数据失败。');
    } finally {
      window.setTimeout(() => setLoadingItemId(null), 600);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-on-surface">我的数据库</h3>
          <p className="mt-1 text-xs leading-relaxed text-on-surface-variant">
            在浏览器本地创建自己的示例数据库，把本地矢量 / 栅格文件存进来，再从这里加载到地图。
            {databases && (
              <span className="ml-1">
                当前 {databases.length} 个库，共 {totalItems} 条数据。
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreating((open) => !open);
            setError(null);
          }}
          className="rounded bg-primary px-3 py-1.5 text-xs text-primary-foreground transition-colors hover:bg-primary/90"
        >
          {creating ? '取消新建' : '+ 新建数据库'}
        </button>
      </div>

      <div className="mt-2 rounded-lg border border-outline-variant bg-surface-container-low px-3 py-2 text-[11px] leading-relaxed text-on-surface-variant">
        自建数据库保存在本机浏览器中，换浏览器或清理站点数据会丢失；其中的数据同样只用于测试与教学参考。
      </div>

      {error && (
        <div className="mt-2 rounded border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
          {error}
        </div>
      )}

      {creating && (
        <div className="mt-3 space-y-2 rounded-lg border border-outline-variant bg-surface p-3">
          <input
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="数据库名称（必填）"
            className="w-full rounded border border-outline-variant bg-surface-container-low px-2.5 py-1.5 text-sm text-on-surface placeholder:text-on-surface-variant/70 focus:border-primary focus:outline-none"
          />
          <textarea
            value={newDescription}
            onChange={(event) => setNewDescription(event.target.value)}
            placeholder="描述（可选）"
            rows={2}
            className="w-full resize-y rounded border border-outline-variant bg-surface-container-low px-2.5 py-1.5 text-sm text-on-surface placeholder:text-on-surface-variant/70 focus:border-primary focus:outline-none"
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleCreate}
              disabled={busy}
              className="rounded bg-primary px-3.5 py-1.5 text-xs text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
            >
              创建
            </button>
          </div>
        </div>
      )}

      <div className="mt-3 space-y-2">
        {databases === null && <Spinner label="正在读取本地数据库..." />}
        {databases && databases.length === 0 && !creating && (
          <EmptyState
            title="还没有自建数据库"
            description="点击「新建数据库」起一个名字，然后把本地 GeoJSON、Shapefile、GeoTIFF、ASC 等文件添加进去。"
          />
        )}
        {(databases ?? []).map((database) => {
          const expanded = expandedId === database.id;
          const editing = editingId === database.id;
          return (
            <div
              key={database.id}
              className="rounded-lg border border-outline-variant bg-surface"
              data-library-database-id={database.id}
            >
              <div className="flex flex-wrap items-start justify-between gap-2 p-3">
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : database.id)}
                  className="flex min-w-0 flex-1 items-start gap-2 text-left"
                >
                  <ThemedIcon name={expanded ? 'chevron-down' : 'chevron-right'} size={13} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-on-surface">
                      {database.name}
                    </span>
                    <span className="mt-0.5 block break-words text-xs leading-relaxed text-on-surface-variant">
                      {database.description || '未填写描述'}
                    </span>
                    <span className="mt-1 block text-[11px] text-on-surface-variant">
                      {database.items.length} 条数据
                    </span>
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      addingToId === database.id ? resetAddForm() : startAdd(database.id)
                    }
                    className="rounded border border-outline-variant px-2 py-1 text-[11px] text-on-surface-variant transition-colors hover:border-primary hover:text-primary"
                    title="向该数据库添加本地文件并设置地区标签"
                    aria-expanded={addingToId === database.id}
                  >
                    + 添加数据
                  </button>
                  <button
                    type="button"
                    onClick={() => startEdit(database)}
                    className="rounded border border-outline-variant px-2 py-1 text-[11px] text-on-surface-variant transition-colors hover:border-primary hover:text-primary"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteDatabase(database)}
                    className="rounded border border-outline-variant px-2 py-1 text-[11px] text-on-surface-variant transition-colors hover:border-error/60 hover:text-error"
                  >
                    删除
                  </button>
                </div>
              </div>

              {addingToId === database.id && (
                <div
                  className="space-y-2 border-t border-outline-variant bg-surface-container-low p-3"
                  data-library-add-form="true"
                >
                  <p className="text-xs font-semibold text-on-surface">添加本地数据并设置地区标签</p>
                  <input
                    type="file"
                    multiple
                    accept=".geojson,.json,.kml,.gpx,.zip,.tif,.tiff,.gtiff,.asc,.png,.jpg,.jpeg,.csv,.txt"
                    onChange={(event) => {
                      setAddFiles(event.target.files ? Array.from(event.target.files) : []);
                    }}
                    className="block w-full cursor-pointer rounded border border-outline-variant bg-surface px-2 py-1.5 text-xs text-on-surface file:mr-2 file:rounded file:border-0 file:bg-primary file:px-2 file:py-1 file:text-primary-foreground"
                  />
                  {addFiles.length > 0 && (
                    <p className="break-all text-[11px] text-on-surface-variant">
                      已选择 {addFiles.length} 个文件：{addFiles.map((file) => file.name).join('、')}
                    </p>
                  )}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <select
                      value={addLevel}
                      onChange={(event) => setAddLevel(event.target.value as RegionLevel | '')}
                      className="rounded border border-outline-variant bg-surface px-2 py-1.5 text-xs text-on-surface focus:border-primary focus:outline-none"
                      aria-label="地区层级"
                    >
                      <option value="">不标注地区</option>
                      <option value="province">省</option>
                      <option value="city">市</option>
                      <option value="county">区县</option>
                    </select>
                    <input
                      value={addRegionName}
                      onChange={(event) => setAddRegionName(event.target.value)}
                      disabled={!addLevel}
                      placeholder="地区名称（如 浙江省，可自定义）"
                      className="rounded border border-outline-variant bg-surface px-2 py-1.5 text-xs text-on-surface placeholder:text-on-surface-variant/70 focus:border-primary focus:outline-none disabled:opacity-50"
                    />
                    <input
                      value={addRegionCode}
                      onChange={(event) => setAddRegionCode(event.target.value)}
                      disabled={!addLevel}
                      placeholder="行政区代码（如 330000）"
                      className="rounded border border-outline-variant bg-surface px-2 py-1.5 text-xs text-on-surface placeholder:text-on-surface-variant/70 focus:border-primary focus:outline-none disabled:opacity-50"
                    />
                  </div>
                  <p className="text-[11px] leading-relaxed text-on-surface-variant">
                    标签只保存名称与代码文本，不含边界几何、坐标中心或 bbox；名称可自定义。
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={resetAddForm}
                      className="rounded border border-outline-variant px-3 py-1 text-xs text-on-surface-variant"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveAdd(database.id)}
                      disabled={busy || addFiles.length === 0}
                      className="rounded bg-primary px-3 py-1 text-xs text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
                    >
                      保存到数据库
                    </button>
                  </div>
                </div>
              )}

              {editing && (
                <div className="space-y-2 border-t border-outline-variant p-3">
                  <input
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    placeholder="数据库名称"
                    className="w-full rounded border border-outline-variant bg-surface-container-low px-2.5 py-1.5 text-sm text-on-surface focus:border-primary focus:outline-none"
                  />
                  <textarea
                    value={editDescription}
                    onChange={(event) => setEditDescription(event.target.value)}
                    placeholder="描述"
                    rows={2}
                    className="w-full resize-y rounded border border-outline-variant bg-surface-container-low px-2.5 py-1.5 text-sm text-on-surface focus:border-primary focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded border border-outline-variant px-3 py-1 text-xs text-on-surface-variant"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveEdit()}
                      disabled={busy}
                      className="rounded bg-primary px-3 py-1 text-xs text-primary-foreground disabled:opacity-60"
                    >
                      保存
                    </button>
                  </div>
                </div>
              )}

              {expanded && (
                <div className="border-t border-outline-variant p-3">
                  {database.items.length === 0 ? (
                    <EmptyState
                      title="这个数据库还没有数据"
                      description="点击右上角「+ 添加数据」选择本地文件；添加后即可在这里加载到地图。"
                    />
                  ) : (
                    <div className="space-y-1.5">
                      {database.items.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-start justify-between gap-2 rounded border border-outline-variant bg-surface-container-low px-2.5 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <ThemedIcon emoji={iconFor(item.category)} size={16} />
                              <span className="truncate text-sm font-medium text-on-surface">
                                {item.name}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] text-on-surface-variant">
                              {item.category} · {item.format} · {formatSize(item.sizeKB)}
                            </p>
                            <p className="mt-0.5 break-all text-[11px] text-on-surface-variant">
                              {item.filename}
                            </p>
                            {item.regionTags && item.regionTags.length > 0 && (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {item.regionTags.map((tag) => (
                                  <span
                                    key={`${tag.level}-${tag.name}-${tag.code}`}
                                    className="rounded-full bg-secondary-container px-1.5 py-0.5 text-[10px] text-secondary"
                                  >
                                    {REGION_LEVEL_LABEL[tag.level]} · {tag.name}
                                    {tag.code ? `（${tag.code}）` : ''}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleRemoveItem(database.id, item)}
                              className="rounded border border-outline-variant px-2 py-1 text-[11px] text-on-surface-variant transition-colors hover:border-error/60 hover:text-error"
                            >
                              移除
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleLoad(database, item)}
                              disabled={loadingItemId === item.id}
                              className="rounded bg-primary px-2.5 py-1 text-[11px] text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
                            >
                              {loadingItemId === item.id ? '加载中...' : '加载到地图'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
