/**
 * 工程库 / 历史工程选择弹窗。
 *
 * - 应用启动时若本地工程库存在历史工程，以 startup 模式先显示此弹窗；
 * - 用户也可以从「地图管理器」随时打开工程库管理历史工程；
 * - 打开工程会替换当前工作区的全部项目（与「打开工程文件」行为一致）。
 */
import { ThemedIcon } from '../ui/FlatIcon';
import type { ProjectLibrarySummary } from '../utils/projectLibrary';

interface ProjectHistoryModalProps {
  open: boolean;
  startup: boolean;
  records: ProjectLibrarySummary[];
  loading?: boolean;
  busyId?: string | null;
  onOpenRecord: (id: string) => void;
  onDeleteRecord: (id: string) => void;
  onNewProject: () => void;
  onRefresh: () => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(2)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}

function formatTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '时间未知';
  try {
    return new Date(ts).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return '时间未知';
  }
}

export default function ProjectHistoryModal({
  open,
  startup,
  records,
  loading = false,
  busyId = null,
  onOpenRecord,
  onDeleteRecord,
  onNewProject,
  onRefresh,
  onClose,
}: ProjectHistoryModalProps) {
  if (!open) return null;

  const handleDelete = (record: ProjectLibrarySummary) => {
    if (confirm(`确定删除工程「${record.name}」吗？删除后无法恢复。`)) {
      onDeleteRecord(record.id);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-on-surface/55 p-4"
      data-project-history="true"
      data-project-history-startup={startup ? 'true' : 'false'}
    >
      <div className="relative flex h-[82vh] w-[94vw] max-w-3xl flex-col overflow-hidden rounded-lg bg-surface shadow-dialog">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-outline-variant px-5 py-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 text-lg font-semibold text-on-surface">
              <ThemedIcon name="folder" emoji="🗂️" size={17} />
              工程库
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-on-surface-variant">
              {startup
                ? '检测到本地已有历史工程。打开历史工程将继续上次的工作，也可以新建一个空白工程。'
                : '工程保存在浏览器本地（IndexedDB），不上传服务器；打开工程会替换当前工作区。'}
            </p>
          </div>
          {!startup && (
            <button
              type="button"
              onClick={onClose}
              className="px-2 text-xl leading-none text-on-surface-variant transition-colors hover:text-primary"
              title="关闭"
            >
              <ThemedIcon name="close" emoji="✕" size={16} />
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {loading ? (
            <div className="flex items-center gap-2 px-2 py-6 text-sm text-on-surface-variant">
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-outline border-t-transparent" />
              正在读取历史工程...
            </div>
          ) : records.length === 0 ? (
            <div className="rounded-lg border border-dashed border-outline-variant bg-surface-container-low px-4 py-6 text-center">
              <p className="text-sm font-medium text-on-surface">本地还没有保存过工程</p>
              <p className="mt-1 text-xs leading-relaxed text-on-surface-variant">
                新建工程后，点击地图管理器里的「保存工程」即可把图层、视图与样式存入工程库。
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {records.map((record) => {
                const busy = busyId === record.id;
                return (
                  <div
                    key={record.id}
                    className="rounded-lg border border-outline-variant bg-surface p-3 transition-colors hover:border-primary/60"
                    data-project-record-id={record.id}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-on-surface">{record.name}</p>
                        <p className="mt-0.5 break-words text-xs leading-relaxed text-on-surface-variant">
                          {record.description || '未填写描述'}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-surface-container-high px-2 py-0.5 text-[11px] text-on-surface-variant">
                        {formatBytes(record.bytes)}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-on-surface-variant">
                      <span>{formatTime(record.savedAt)}</span>
                      <span>{record.projectCount} 个地图</span>
                      <span>{record.layerCount} 个图层</span>
                    </div>
                    <div className="mt-2 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => handleDelete(record)}
                        disabled={busy}
                        className="rounded border border-outline-variant px-2.5 py-1 text-xs text-on-surface-variant transition-colors hover:border-error/60 hover:text-error disabled:opacity-60"
                      >
                        删除
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenRecord(record.id)}
                        disabled={busy}
                        className="rounded bg-primary px-3.5 py-1 text-xs text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
                      >
                        {busy ? '打开中...' : '打开工程'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-outline-variant px-4 py-3">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="rounded border border-outline-variant px-3 py-1.5 text-xs text-on-surface-variant transition-colors hover:border-primary hover:text-primary disabled:opacity-60"
          >
            刷新列表
          </button>
          <div className="flex items-center gap-2">
            {!startup && (
              <button
                type="button"
                onClick={onClose}
                className="rounded bg-surface-container-high px-4 py-1.5 text-sm text-on-surface transition-colors hover:bg-surface-container-highest"
              >
                关闭
              </button>
            )}
            <button
              type="button"
              onClick={onNewProject}
              className="rounded bg-primary px-4 py-1.5 text-sm text-primary-foreground transition-colors hover:bg-primary/90"
            >
              新建空白工程
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
