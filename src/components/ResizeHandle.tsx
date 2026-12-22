import React, { useEffect, useRef, useState } from 'react';

interface ResizeHandleProps {
  direction: 'horizontal' | 'vertical';
  label: string;
  onDragStart?: () => void;
  onDragDelta: (deltaPx: number) => void;
  onDragEnd?: () => void;
  onDoubleClick?: () => void;
  className?: string;
}

/**
 * VS Code-style interactive splitter sash using Pointer Events.
 * Emits total pixel delta from drag start so fast drags never accumulate rounding drift.
 * Automatically cleans up listeners and body cursor/selection state on cancel, blur, or unmount.
 */
export const ResizeHandle: React.FC<ResizeHandleProps> = ({
  direction,
  label,
  onDragStart,
  onDragDelta,
  onDragEnd,
  onDoubleClick,
  className = '',
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);
  const callbacksRef = useRef({ onDragStart, onDragDelta, onDragEnd });

  useEffect(() => {
    callbacksRef.current = { onDragStart, onDragDelta, onDragEnd };
  }, [onDragStart, onDragDelta, onDragEnd]);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    cleanupRef.current?.();

    const startCoord = direction === 'horizontal' ? e.clientY : e.clientX;
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = direction === 'horizontal' ? 'row-resize' : 'col-resize';
    document.body.style.userSelect = 'none';

    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // Fallback window listeners handle browsers/environments that reject capture
    }

    setIsDragging(true);
    callbacksRef.current.onDragStart?.();

    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', finish);
      try {
        if (targetEl.hasPointerCapture(pointerId)) {
          targetEl.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore release errors if element unmounted
      }
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      cleanupRef.current = null;
      setIsDragging(false);
      callbacksRef.current.onDragEnd?.();
    };

    const onMove = (ev: PointerEvent) => {
      const current = direction === 'horizontal' ? ev.clientY : ev.clientX;
      callbacksRef.current.onDragDelta(current - startCoord);
    };

    cleanupRef.current = finish;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', finish);
  };

  const isHorizontal = direction === 'horizontal';
  const hasExplicitPosition = /\b(absolute|fixed|sticky|relative)\b/.test(className);

  return (
    <div
      role="separator"
      aria-orientation={isHorizontal ? 'horizontal' : 'vertical'}
      aria-label={label}
      title={
        isHorizontal
          ? 'Drag to resize bottom dock · Double-click to maximize/restore'
          : 'Drag left/right to resize panel · Double-click to toggle wide width'
      }
      onPointerDown={handlePointerDown}
      onDoubleClick={onDoubleClick}
      className={`group ${hasExplicitPosition ? '' : 'relative'} shrink-0 touch-none select-none z-20 ${
        isHorizontal ? 'h-[6px] w-full cursor-row-resize' : 'w-[6px] h-full cursor-col-resize'
      } ${className}`}
    >
      <div
        className={`absolute transition-colors duration-100 ${
          isHorizontal ? 'inset-x-0 top-0 h-[2px]' : 'inset-y-0 left-0 w-[2px]'
        } ${
          isDragging ? 'bg-[#C99513]' : 'bg-transparent group-hover:bg-[#C99513]/75'
        }`}
      />
    </div>
  );
};
