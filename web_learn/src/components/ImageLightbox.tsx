import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ImgHTMLAttributes,
  type ReactNode,
} from 'react';

export interface ZoomImagePayload {
  src: string;
  alt: string;
  caption?: string;
}

interface ImageZoomContextValue {
  openImage: (image: ZoomImagePayload, trigger?: HTMLElement | null) => void;
}

const ImageZoomContext = createContext<ImageZoomContextValue | null>(null);

/** 图片放大查看：全站共用一个浮层，点击任意接入的图片即可打开。 */
export function ImageZoomProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ZoomImagePayload | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  const openImage = useCallback((image: ZoomImagePayload, trigger?: HTMLElement | null) => {
    triggerRef.current =
      trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setActive(image);
  }, []);

  const close = useCallback(() => {
    setActive(null);
    window.setTimeout(() => {
      triggerRef.current?.focus?.();
    }, 0);
  }, []);

  useEffect(() => {
    if (!active) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    const focusTimer = window.setTimeout(() => closeButtonRef.current?.focus(), 0);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [active, close]);

  const value = useMemo(() => ({ openImage }), [openImage]);

  return (
    <ImageZoomContext.Provider value={value}>
      {children}
      {active && (
        <div
          className="image-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="图片放大查看"
          onClick={close}
        >
          <button
            ref={closeButtonRef}
            type="button"
            className="image-lightbox-close"
            onClick={(event) => {
              event.stopPropagation();
              close();
            }}
            aria-label="关闭图片放大查看"
            title="关闭（Esc）"
          >
            ×
          </button>
          <figure className="image-lightbox-figure" onClick={(event) => event.stopPropagation()}>
            <img className="image-lightbox-image" src={active.src} alt={active.alt} />
            {(active.caption || active.alt) && (
              <figcaption className="image-lightbox-caption">
                <span className="image-lightbox-caption-title">{active.caption || active.alt}</span>
              </figcaption>
            )}
          </figure>
        </div>
      )}
    </ImageZoomContext.Provider>
  );
}

export function useImageZoom(): ImageZoomContextValue {
  const context = useContext(ImageZoomContext);
  if (!context) {
    throw new Error('useImageZoom 必须在 ImageZoomProvider 内使用');
  }
  return context;
}

type ZoomableImageProps = ImgHTMLAttributes<HTMLImageElement> & {
  caption?: string;
};

/** 带点击/键盘放大能力的图片；保留原 img 的全部属性与现有样式选择器。 */
export function ZoomableImage({
  src,
  alt = '',
  caption,
  className,
  onClick,
  onKeyDown,
  ...rest
}: ZoomableImageProps) {
  const { openImage } = useImageZoom();
  const resolvedSrc = src;
  if (!resolvedSrc) return null;

  const open = (trigger: HTMLElement | null) => {
    openImage({ src: resolvedSrc, alt, caption }, trigger);
  };

  return (
    <img
      {...rest}
      src={resolvedSrc}
      alt={alt}
      className={`zoomable-image${className ? ` ${className}` : ''}`}
      role="button"
      tabIndex={0}
      aria-haspopup="dialog"
      aria-label={`放大查看：${alt || '图片'}`}
      title="点击放大查看"
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) open(event.currentTarget);
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (!event.defaultPrevented && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          open(event.currentTarget);
        }
      }}
    />
  );
}
