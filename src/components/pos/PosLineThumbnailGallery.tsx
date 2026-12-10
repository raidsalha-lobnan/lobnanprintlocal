import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Image as ImageIcon, Maximize2, X } from 'lucide-react';

interface PosLineThumbnailGalleryProps {
  itemName: string;
  images: string[];
  onClose: () => void;
}

/** Read-only preview of the thumbnails already attached to a POS invoice line. */
export const PosLineThumbnailGallery: React.FC<PosLineThumbnailGalleryProps> = ({
  itemName, images, onClose
}) => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isZoomed, setIsZoomed] = useState(false);
  const zoomRef = useRef<HTMLDivElement>(null);
  const currentIndex = Math.min(selectedIndex, Math.max(images.length - 1, 0));
  const activeImage = images[currentIndex];
  const showPrevious = () => setSelectedIndex(index => (index + images.length - 1) % images.length);
  const showNext = () => setSelectedIndex(index => (index + 1) % images.length);

  useEffect(() => {
    if (!isZoomed) return;
    zoomRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        setIsZoomed(false);
      } else if (event.key === 'ArrowLeft' && images.length > 1) {
        event.preventDefault();
        event.stopImmediatePropagation();
        showNext();
      } else if (event.key === 'ArrowRight' && images.length > 1) {
        event.preventDefault();
        event.stopImmediatePropagation();
        showPrevious();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isZoomed, images.length]);

  if (images.length === 0) return null;

  return (
    <section
      dir="rtl"
      data-pos-line-image-gallery
      className="shrink-0 border-t-2 border-blue-400 bg-[#f7faff] shadow-[0_-2px_8px_rgba(30,64,175,0.08)]"
      aria-label={`صور البند ${itemName || 'المحدد'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-100 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2 text-xs font-bold text-slate-800">
          <ImageIcon className="h-4 w-4 shrink-0 text-blue-600" />
          <span className="truncate">صور الصنف: {itemName || 'البند المحدد'}</span>
          <span className="shrink-0 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] text-blue-800">
            {images.length} صور
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setIsZoomed(true)}
            className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-blue-50 hover:text-blue-700"
            title="تكبير الصورة المحددة"
            aria-label="تكبير الصورة المحددة"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-rose-50 hover:text-rose-700"
            title="إغلاق شريط الصور"
            aria-label="إغلاق شريط الصور"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="flex flex-col gap-3 p-2.5 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {images.length > 1 && (
            <button type="button" onClick={showPrevious} className="shrink-0 rounded p-1.5 text-slate-600 hover:bg-blue-100" title="الصورة السابقة" aria-label="الصورة السابقة">
              <ChevronRight className="h-5 w-5" />
            </button>
          )}
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto px-1 py-1" role="group" aria-label="اختيار صورة مصغرة">
            {images.map((image, index) => (
              <button
                key={index}
                type="button"
                onClick={() => setSelectedIndex(index)}
                aria-label={`عرض الصورة ${index + 1} من ${images.length}`}
                aria-pressed={index === currentIndex}
                className={`relative h-28 w-32 shrink-0 overflow-hidden rounded-lg border-2 bg-white p-1 transition-colors sm:h-32 sm:w-36 ${index === currentIndex ? 'border-blue-600 ring-1 ring-blue-300' : 'border-slate-200 hover:border-blue-400'}`}
              >
                <img src={image} alt={`صورة مصغرة ${index + 1}`} loading="lazy" className="h-full w-full rounded object-contain" />
                <span className={`absolute bottom-1 left-1 rounded px-1 text-[10px] ${index === currentIndex ? 'bg-blue-700 text-white' : 'bg-white/90 text-slate-700'}`}>{index + 1}</span>
              </button>
            ))}
          </div>
          {images.length > 1 && (
            <button type="button" onClick={showNext} className="shrink-0 rounded p-1.5 text-slate-600 hover:bg-blue-100" title="الصورة التالية" aria-label="الصورة التالية">
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setIsZoomed(true)}
          className="group relative flex h-36 w-full shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-300 bg-white p-1 lg:w-56"
          title="اضغط لتكبير الصورة"
          aria-label={`تكبير الصورة ${currentIndex + 1}`}
        >
          <img src={activeImage} alt={`معاينة الصورة ${currentIndex + 1} للبند`} className="h-full w-full object-contain" />
          <span className="absolute bottom-1 right-1 rounded bg-slate-900/75 px-1.5 py-0.5 text-[10px] text-white opacity-0 transition-opacity group-hover:opacity-100">اضغط للتكبير</span>
        </button>
      </div>
      {isZoomed && (
        <div
          ref={zoomRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={`تكبير صور ${itemName || 'البند'}`}
          className="fixed inset-0 z-[100000] flex flex-col items-center justify-center gap-3 bg-slate-950/95 p-3 outline-none"
          onClick={() => setIsZoomed(false)}
        >
          <div className="flex w-full max-w-6xl items-center justify-between gap-3 text-white" onClick={event => event.stopPropagation()}>
            <span className="truncate text-sm font-bold">{itemName || 'صور البند'} — {currentIndex + 1} / {images.length}</span>
            <button type="button" className="rounded bg-white/15 p-2 hover:bg-white/25" onClick={() => setIsZoomed(false)} aria-label="إغلاق التكبير"><X className="h-6 w-6" /></button>
          </div>
          <div className="flex min-h-0 w-full max-w-6xl flex-1 items-center justify-center gap-2" onClick={event => event.stopPropagation()}>
            {images.length > 1 && <button type="button" onClick={showPrevious} className="rounded bg-white/10 p-2 text-white hover:bg-white/20" aria-label="الصورة السابقة"><ChevronRight className="h-6 w-6" /></button>}
            <img src={activeImage} alt={`الصورة ${currentIndex + 1}`} className="max-h-full min-w-0 max-w-full flex-1 object-contain" />
            {images.length > 1 && <button type="button" onClick={showNext} className="rounded bg-white/10 p-2 text-white hover:bg-white/20" aria-label="الصورة التالية"><ChevronLeft className="h-6 w-6" /></button>}
          </div>
        </div>
      )}
    </section>
  );
};
