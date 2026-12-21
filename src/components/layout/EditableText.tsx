/**
 * 布局视图内可编辑文字
 *
 * 图例/比例尺/图表里的文字既可能是用户手动输入，也可能是系统自动生成
 * （分类值、统计值）。统一用这个组件：直接双击即可删减、换行，
 * 失焦时把纯文本回传，由布局配置持久化。
 *
 * 注意：
 * - 使用手动 innerText 同步，避免受控 contentEditable 在输入过程中被 React 重置光标；
 * - pointerdown/click 阻止冒泡，避免编辑文字时触发外层图例/比例尺的拖动或长按。
 */
import { useEffect, useRef } from 'react';

export interface EditableTextProps {
  /** 持久化键（图例条目键 / 比例尺刻度下标 / 图表数值键） */
  id: string;
  text: string;
  onCommit?: (id: string, text: string) => void;
  className?: string;
  style?: React.CSSProperties;
  title?: string;
}

export function EditableText({ id, text, onCommit, className, style, title }: EditableTextProps) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el && el.innerText !== text) {
      el.innerText = text;
    }
  }, [text]);

  return (
    <span
      ref={ref}
      className={className}
      title={title}
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // 让 Enter / Shift+Enter 走浏览器默认换行，同时避免触发全局快捷键
        e.stopPropagation();
      }}
      onBlur={(e) => onCommit?.(id, e.currentTarget.innerText.replace(/\r/g, ''))}
      style={{
        outline: 'none',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        cursor: 'text',
        ...style,
      }}
    />
  );
}
