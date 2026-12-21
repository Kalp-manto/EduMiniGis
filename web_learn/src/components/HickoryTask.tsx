/**
 * 山核桃情景任务 · 教学站互动组件
 *
 * - HickoryOverview：显示与 MiniGIS 的连接状态、15 个小山问答的完成情况、平台九幕进度与成绩；
 * - HickoryQuestionCard：展示题目与选项，可在教学站直接作答，也可显示从 MiniGIS 同步来的完成记录。
 */
import { hickoryBridge, useHickoryBridge } from '../lib/hickoryBridge.ts';
import {
  HICKORY_ACT_MAP,
  HICKORY_ACTS,
  HICKORY_QUESTION_ORDER,
  HICKORY_QUESTIONS,
} from '../content/hickory.ts';

function openPlatform(): void {
  hickoryBridge.requestPlatformFocus();
  window.dispatchEvent(new Event('learn:open-platform'));
}

export function HickoryOverview() {
  const snapshot = useHickoryBridge();
  const { answers, pending, platform, platformReady, synced, lastError } = snapshot;
  const total = HICKORY_QUESTION_ORDER.length;
  const completedCount = HICKORY_QUESTION_ORDER.filter((id) => answers[id]?.correct).length;
  const attemptedCount = HICKORY_QUESTION_ORDER.filter((id) => answers[id] && !answers[id].correct).length;
  const completedActs = platform?.completedActIds?.length ?? 0;
  const totalActs = HICKORY_ACTS.length;
  const currentActTitle = platform?.currentActId ? HICKORY_ACT_MAP[platform.currentActId]?.title ?? null : null;
  const platformCompleted = Boolean(platform?.completed);
  const score = platform?.score ?? null;

  return (
    <section className="hickory-overview" data-testid="hickory-overview">
      <header className="hickory-overview-head">
        <div>
          <p className="hickory-overview-kicker">山核桃情景任务 · 双向同步</p>
          <h4>在 MiniGIS 或本页完成小山问答，进度都会记在这里</h4>
        </div>
        <span
          className={`hickory-connection${platformReady ? ' is-on' : ''}`}
          data-testid="hickory-connection"
        >
          {platformReady ? 'MiniGIS 已连接' : 'MiniGIS 未连接'}
        </span>
      </header>

      <div className="hickory-overview-stats">
        <div className="hickory-stat" data-testid="hickory-stat-questions">
          <span>小山问答</span>
          <strong>
            {completedCount}
            <em> / {total}</em>
          </strong>
          <small>
            已答对{attemptedCount > 0 ? `，另有 ${attemptedCount} 题已尝试待答对` : ''}
          </small>
        </div>
        <div className="hickory-stat" data-testid="hickory-stat-acts">
          <span>平台九幕进度</span>
          <strong>
            {completedActs}
            <em> / {totalActs}</em>
          </strong>
          <small>
            {platformCompleted
              ? '平台九幕已完成'
              : currentActTitle
                ? `当前：${currentActTitle}`
                : platformReady
                  ? '平台任务尚未出发'
                  : '打开平台后自动同步'}
          </small>
        </div>
        <div className="hickory-stat" data-testid="hickory-stat-sync">
          <span>同步状态</span>
          <strong className="hickory-stat-text">
            {pending.length > 0 ? `待同步 ${pending.length} 条` : synced ? '已同步' : '仅本页记录'}
          </strong>
          <small>
            {pending.length > 0
              ? '平台就绪后会自动补发'
              : platformReady
                ? '作答会实时发送给 MiniGIS'
                : '打开平台后自动合并两边记录'}
          </small>
        </div>
        {score && (
          <div className="hickory-stat" data-testid="hickory-stat-score">
            <span>平台评分</span>
            <strong>
              {score.total}
              <em> 分</em>
            </strong>
            <small>{score.grade} · 小山问答 30 + 任务完成 30 + 行为规则 40</small>
          </div>
        )}
      </div>

      <ul className="hickory-overview-list" aria-label="小山问答完成清单">
        {HICKORY_QUESTION_ORDER.map((id) => {
          const question = HICKORY_QUESTIONS[id];
          const record = answers[id];
          const state = record?.correct ? 'done' : record ? 'tried' : 'todo';
          return (
            <li key={id} className={`hickory-overview-item is-${state}`} data-question-id={id}>
              <span className="hickory-overview-mark">{state === 'done' ? '✓' : state === 'tried' ? '…' : '○'}</span>
              <span className="hickory-overview-label">{question.label}</span>
              <span className="hickory-overview-state">
                {state === 'done' ? '已完成' : state === 'tried' ? '已尝试' : '未作答'}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="hickory-overview-actions">
        {!platformReady && (
          <button type="button" className="hickory-btn-primary" onClick={openPlatform} data-testid="hickory-open-platform">
            打开 MiniGIS 平台同步
          </button>
        )}
        <span className="hickory-overview-tip">
          在 MiniGIS 里完成小山问答，会自动记录到这里并显示「已完成」；在本页作答也会发送给 MiniGIS 判定完成并计入评分。
        </span>
        <button
          type="button"
          className="hickory-btn-ghost"
          onClick={() => hickoryBridge.clearLocalRecords()}
          data-testid="hickory-clear-local"
        >
          清空本页记录
        </button>
      </div>
      {lastError && (
        <p className="hickory-error" role="alert">
          {lastError}
        </p>
      )}
    </section>
  );
}

export function HickoryQuestionCard({ questionId }: { questionId: string }) {
  const question = HICKORY_QUESTIONS[questionId];
  const snapshot = useHickoryBridge();
  if (!question) return null;

  const record = snapshot.answers[questionId];
  const correct = Boolean(record?.correct);
  const pendingSync = snapshot.pending.some((item) => item.questionId === questionId);
  const chosenOption = record ? question.options.find((option) => option.id === record.optionId) : null;

  const statusText = correct
    ? `已完成${record && record.attempts > 1 ? ` · 第 ${record.attempts} 次答对` : ' · 首次答对'}`
    : record
      ? '已尝试，尚未答对'
      : '未作答';

  return (
    <section
      className={`hickory-question${correct ? ' is-done' : record ? ' is-tried' : ''}`}
      data-testid={`hickory-question-${questionId}`}
      data-question-id={questionId}
    >
      <header className="hickory-question-head">
        <div>
          <p className="hickory-question-kicker">
            {question.kind === 'act' ? '小山阶段提问' : '小山追问（感叹号）'}
          </p>
          <h4>{question.label}</h4>
        </div>
        <span
          className={`hickory-status${correct ? ' is-done' : record ? ' is-tried' : ''}`}
          data-testid={`hickory-status-${questionId}`}
        >
          {statusText}
        </span>
      </header>

      <p className="hickory-question-text">{question.question}</p>

      <div className="hickory-options">
        {question.options.map((option) => {
          const chosen = record?.optionId === option.id;
          const showCorrect = correct && option.verdict === 'best';
          const showWrong = chosen && !correct;
          return (
            <button
              key={option.id}
              type="button"
              className={`hickory-option${showCorrect ? ' is-correct' : ''}${showWrong ? ' is-wrong' : ''}${chosen ? ' is-chosen' : ''}`}
              disabled={correct}
              onClick={() => hickoryBridge.submitAnswer(questionId, option.id)}
              data-testid={`hickory-option-${questionId}-${option.id}`}
            >
              <span className="hickory-option-id">{option.id.toUpperCase()}</span>
              <span>{option.text}</span>
            </button>
          );
        })}
      </div>

      {record && (
        <div className={`hickory-feedback is-${record.verdict}`} data-testid={`hickory-feedback-${questionId}`}>
          <p>
            <strong>{record.verdict === 'partial' ? '小山（部分正确）：' : '小山：'}</strong>
            {chosenOption?.reply ?? '已答对，反馈已记录。'}
          </p>
          {record.verdict === 'best' && <p className="hickory-feedback-praise">{question.praise}</p>}
          {record.verdict === 'best' && question.tipAfter && (
            <p className="hickory-feedback-tip">下一步：{question.tipAfter}</p>
          )}
          <p className="hickory-sync-line" data-testid={`hickory-sync-${questionId}`}>
            {pendingSync
              ? '已记录在本页，等待同步到 MiniGIS…'
              : snapshot.platformReady
                ? '已同步到 MiniGIS'
                : '已记录在本页，打开 MiniGIS 平台后自动同步'}
          </p>
        </div>
      )}

      {!record && <p className="hickory-hint">提示：{question.hint}</p>}
    </section>
  );
}
