import React from 'react';
import EditorModal from './EditorModal';
import { FULL_IMAGE_CROP, validImageCrop, type FreePdfAsset, type ImageCrop } from '../lib/freePdf';
const button = 'rounded-lg border border-gray-700 px-4 py-2.5 text-sm hover:border-pink-400 disabled:opacity-40';
export default function FreePdfCrop({ asset, initial, onSave, onClose }: { asset: FreePdfAsset; initial: ImageCrop; onSave(crop: ImageCrop): void; onClose(): void }) {
  const [crop, setCrop] = React.useState(initial), [image, setImage] = React.useState<ImageBitmap>(), [error, setError] = React.useState('');
  const canvas = React.useRef<HTMLCanvasElement>(null), start = React.useRef<{ x: number; y: number; crop: ImageCrop; mode: 'move' | 'select' | 'resize' }>();
  const scale = Math.min(1, 1000 / asset.width, 760 / asset.height), width = Math.round(asset.width * scale), height = Math.round(asset.height * scale);
  React.useEffect(() => { let active = true, bitmap: ImageBitmap | undefined; void createImageBitmap(asset.blob).then(value => { bitmap = value; if (active) setImage(value); else value.close(); }).catch(() => setError('Não foi possível abrir a imagem.')); return () => { active = false; bitmap?.close(); }; }, [asset.blob]);
  React.useEffect(() => {
    const node = canvas.current; if (!node || !image) return; node.width = width; node.height = height;
    const ctx = node.getContext('2d')!; ctx.drawImage(image, 0, 0, width, height);
    const x = crop.x * width, y = crop.y * height, w = crop.width * width, h = crop.height * height;
    ctx.fillStyle = '#000000a8'; ctx.fillRect(0, 0, width, y); ctx.fillRect(0, y + h, width, height - y - h); ctx.fillRect(0, y, x, h); ctx.fillRect(x + w, y, width - x - w, h);
    ctx.strokeStyle = '#f472b6'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h); ctx.fillStyle = '#f472b6'; ctx.fillRect(x + w - 6, y + h - 6, 12, 12);
  }, [crop, image, width, height]);
  const point = (event: React.PointerEvent) => { const box = canvas.current!.getBoundingClientRect(); return { x: Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)), y: Math.max(0, Math.min(1, (event.clientY - box.top) / box.height)) }; };
  const percent = (key: keyof ImageCrop, value: number) => { const next = { ...crop, [key]: value / 100 }; if (validImageCrop(next)) setCrop(next); };
  return <EditorModal title="Recortar imagem" closeLabel="Fechar recorte" doneLabel="Cancelar" footerText="O arquivo original é preservado. Arraste uma área para selecionar ou arraste o recorte para reposicionar." onClose={onClose} footerActions={<button className={button + ' bg-pink-600'} disabled={!image || !validImageCrop(crop)} onClick={() => onSave(crop)}>Aplicar recorte</button>}>
    {error && <p role="alert">{error}</p>}
    <canvas ref={canvas} aria-label="Área de recorte da imagem" data-testid="free-pdf-crop" className="mx-auto block max-h-[55dvh] max-w-full touch-none border border-gray-600 object-contain" style={{ width: 'auto', height: 'auto', maxWidth: '100%', maxHeight: '55dvh' }}
      onPointerDown={event => { if (!image) return; event.preventDefault(); const p = point(event), inside = p.x >= crop.x && p.y >= crop.y && p.x <= crop.x + crop.width && p.y <= crop.y + crop.height; const rect = event.currentTarget.getBoundingClientRect(), radius = event.pointerType === "touch" ? 28 : 14; const resize = Math.abs(p.x - crop.x - crop.width) < radius / rect.width && Math.abs(p.y - crop.y - crop.height) < radius / rect.height; start.current = { ...p, crop, mode: resize ? 'resize' : inside && (crop.width < .999 || crop.height < .999) ? 'move' : 'select' }; event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={event => { const previous = start.current; if (!previous) return; const p = point(event); let next: ImageCrop;
        if (previous.mode === 'move') next = { ...previous.crop, x: Math.max(0, Math.min(1 - previous.crop.width, previous.crop.x + p.x - previous.x)), y: Math.max(0, Math.min(1 - previous.crop.height, previous.crop.y + p.y - previous.y)) };
        else if (previous.mode === 'resize') next = { ...previous.crop, width: Math.max(.001, p.x - previous.crop.x), height: Math.max(.001, p.y - previous.crop.y) };
        else next = { x: Math.min(p.x, previous.x), y: Math.min(p.y, previous.y), width: Math.max(.001, Math.abs(p.x - previous.x)), height: Math.max(.001, Math.abs(p.y - previous.y)) };
        if (validImageCrop(next)) setCrop(next);
      }} onPointerUp={() => { start.current = undefined; }} onPointerCancel={() => { start.current = undefined; }} />
    <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{([['x', 'Esquerda (%)'], ['y', 'Topo (%)'], ['width', 'Largura do recorte (%)'], ['height', 'Altura do recorte (%)']] as const).map(([key, label]) => <label key={key} className="grid gap-1 text-xs">{label}<input aria-label={label} type="number" min={key === 'x' || key === 'y' ? 0 : .1} max={100} step={.1} value={Math.round(crop[key] * 1000) / 10} onChange={event => percent(key, event.target.valueAsNumber)} className="rounded-lg border border-gray-700 bg-black p-2" /></label>)}</div>
    <button className={button + ' mt-4'} onClick={() => setCrop({ ...FULL_IMAGE_CROP })}>Restaurar imagem inteira</button>
  </EditorModal>;
}
