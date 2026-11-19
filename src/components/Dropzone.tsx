import { useRef, useState, type DragEvent, type ReactNode } from 'react';

// Formats every browser and the app can render. HEIC (the iPhone/Mac Photos
// default) isn't one — Chrome shows a broken image — so it's refused up front.
// Keep in step with the backend's imageUpload filter.
const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];

/** Drag-and-drop (or click-to-browse) image upload target. No preview — pair it
 * with a separate thumbnail if the caller wants to show the current image.
 * Pass `onFiles` instead of `onFile` to accept several images at once.
 * Pass `children` (and usually `className`) to make any element the drop target,
 * e.g. the current image itself, instead of the default dashed box. */
export function Dropzone({
  uploading,
  hint = 'JPG, PNG or WebP, up to 5MB.',
  onFile,
  onFiles,
  className = 'min-h-28 w-full rounded-lg border-2 border-dashed border-ink-200 bg-ink-50 hover:border-ink-300',
  children,
}: {
  uploading: boolean;
  hint?: string;
  onFile?: (file: File) => void;
  onFiles?: (files: File[]) => void;
  className?: string;
  children?: ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [rejected, setRejected] = useState<string | null>(null);

  function handleFiles(files: FileList | null) {
    const all = Array.from(files ?? []);
    // `accept` only filters the browse dialog, so drops are checked here too
    const list = all.filter((f) => ACCEPTED.includes(f.type));
    const bad = all.filter((f) => !ACCEPTED.includes(f.type));
    setRejected(
      bad.length
        ? `${bad.map((f) => f.name).join(', ')} can't be used. Export as JPG or PNG first.`
        : null,
    );
    if (!list.length) return;
    if (onFiles) onFiles(list);
    else onFile?.(list[0]);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    handleFiles(e.dataTransfer.files);
  }

  return (
    <div className="space-y-1">
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`relative flex cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden text-center transition ${className} ${
          dragging ? 'ring-2 ring-brand-400 ring-offset-2' : ''
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED.join(',')}
          multiple={!!onFiles}
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        {children ?? (
          <>
            <p className="px-3 text-xs font-medium text-ink-500">
              {onFiles ? 'Drag images here' : 'Drag an image here'}, or click to browse
            </p>
            <p className="px-3 text-[11px] text-ink-300">{hint}</p>
          </>
        )}
        {uploading && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/80 text-xs font-medium text-ink-700">
            Uploading...
          </div>
        )}
      </div>
      {rejected && <p className="text-[11px] text-red-600">{rejected}</p>}
    </div>
  );
}
