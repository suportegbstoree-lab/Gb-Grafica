import { usePdfTouchGestures } from '../hooks/usePdfTouchGestures';
import { useCompactLayout } from '../hooks/useCompactLayout';
import React from 'react';
import { freePdfPixels, hitFreePdfLayer, imageLocalPoint, layerBox, clampLayerBox, withLayerBox, type FreePdfLayer, type FreePdfPage, type FreePdfProject } from '../lib/freePdf';
import { drawFreePdfPage, prepareFreePdfResources, type FreePdfResources } from '../services/freePdfRender';
import type { PersonalizationFont } from '../lib/textCustomization';
const button = 'rounded-lg border border-gray-700 px-3 py-2 text-sm hover:border-pink-400 disabled:opacity-40';
export default function FreePdfCanvas({ project, page, fonts, selected, busy, onSelect, onChange, onEditText, onMenu }: {
  project: FreePdfProject; page: FreePdfPage; fonts: PersonalizationFont[]; selected?: string; busy: boolean;
  onSelect(id?: string): void; onChange(layer: FreePdfLayer): void; onEditText(id: string): void;
  onMenu?(point: { x: number; y: number }, anchor: HTMLElement, layerId?: string): void;
}) {
  const canvas = React.useRef<HTMLCanvasElement>(null), frame = React.useRef<HTMLDivElement>(null);
  const usable = React.useRef<FreePdfResources>();
  const [resources, setResources] = React.useState<FreePdfResources>(), [error, setError] = React.useState('');
  const [zoom, setZoom] = React.useState<number | null>(null), [fit, setFit] = React.useState(.15);
  const [pan, setPan] = React.useState(false);
  const compact = useCompactLayout();
  const panning = React.useRef<{ x: number; y: number; left: number; top: number }>();
  const [preview, setPreview] = React.useState<FreePdfLayer>();
  const drag = React.useRef<{ layer: FreePdfLayer; point: { x: number; y: number }; resize: boolean; latest?: FreePdfLayer }>();
  const pixels = freePdfPixels(page), scale = zoom === null ? fit : zoom * 72 / 300;
  const gestures = usePdfTouchGestures(frame, canvas, scale, next => setZoom(next * 300 / 72), () => { drag.current = undefined; panning.current = undefined; setPreview(undefined); });
  const fontKey = JSON.stringify([...new Set(page.layers.flatMap(layer => layer.type === 'text' ? [layer.line.fontId] : []))].sort());
  const barcodeKey = JSON.stringify(page.layers.filter(layer => layer.type === 'barcode').map(layer => [layer.id, layer.value, layer.size]));
  React.useEffect(() => {
    let active = true, prepared: FreePdfResources | undefined;
    setResources(undefined); setError('');
    void prepareFreePdfResources(project, page, fonts).then(result => { prepared = result; if (active) { usable.current = result; setError(''); setResources(result); } else result.dispose(); }).catch(failure => { if (active) setError(failure.message); });
    return () => { active = false; if (usable.current === prepared) usable.current = undefined; prepared?.dispose(); };
  }, [page.id, page.sourceId, page.sourcePage, project.assets, project.sources, fontKey, barcodeKey, fonts]);
  React.useEffect(() => {
    const node = frame.current; if (!node) return;
    const resize = () => setFit(Math.max(.005, Math.min((node.clientWidth - 24) / pixels.width, (node.clientHeight - 24) / pixels.height)));
    resize(); const observer = new ResizeObserver(resize); observer.observe(node); return () => observer.disconnect();
  }, [pixels.width, pixels.height]);
  React.useEffect(() => {
    const node = canvas.current; if (!node || !resources || usable.current !== resources) return;
    const drawing = preview ? { ...page, layers: page.layers.map(layer => layer.id === preview.id ? preview : layer) } : page;
    try {
      drawFreePdfPage(node, project, drawing, fonts, resources);
      const current = drawing.layers.find(layer => layer.id === selected); if (!current) return;
      const ctx = node.getContext('2d')!, box = layerBox(current), angle = current.type === 'text' ? 0 : current.rotation * Math.PI / 180;
      ctx.save(); ctx.translate(box.x + box.width / 2, box.y + box.height / 2); ctx.rotate(angle);
      const thickness = 1.5 / scale, handle = (compact ? 20 : 10) / scale;
      ctx.strokeStyle = current.locked ? '#94a3b8' : '#f472b6'; ctx.fillStyle = current.locked ? '#94a3b8' : '#f472b6'; ctx.lineWidth = thickness; ctx.setLineDash([5 / scale, 3 / scale]);
      ctx.strokeRect(-box.width / 2, -box.height / 2, box.width, box.height);
      if (!current.locked) ctx.fillRect(box.width / 2 - handle / 2, box.height / 2 - handle / 2, handle, handle);
      ctx.restore();
    } catch (failure) { setError((failure as Error).message); }
  }, [page, project, fonts, resources, selected, preview, scale, compact]);
  function point(event: { clientX: number; clientY: number }) { const rect = canvas.current!.getBoundingClientRect(); return { x: (event.clientX - rect.left) * pixels.width / rect.width, y: (event.clientY - rect.top) * pixels.height / rect.height }; }
  const percent = Math.round(scale * 300 / 72 * 100);
  const zoomBy = (factor: number) => setZoom(Math.max(.1, Math.min(4, scale * 300 / 72 * factor)));
  return <section aria-label="Canvas do editor livre" className="pdf-interactive-preview min-w-0 space-y-2 rounded-xl border border-gray-800 bg-[#0e1016] p-2">
    <div className="flex flex-wrap items-center justify-between gap-2 p-1"><span className="text-xs text-gray-400">{Math.round(page.width * 25.4 / 72 * 10) / 10} × {Math.round(page.height * 25.4 / 72 * 10) / 10} mm · 300 DPI</span><div className="flex flex-wrap items-center gap-1"><button className={button} type="button" aria-label="Diminuir zoom do editor livre" onClick={() => zoomBy(.8)}>−</button><button className={button} type="button" aria-label="Ajustar página" aria-pressed={zoom === null} onClick={() => setZoom(null)}>{compact ? "Ajustar" : "Ajustar página"}</button><button className={button} type="button" aria-label="Aumentar zoom do editor livre" onClick={() => zoomBy(1.25)}>+</button>{!compact && <><button className={button} type="button" onClick={() => setZoom(1)}>100%</button><button className={button} type="button" aria-pressed={pan} onClick={() => setPan(value => !value)}>Mover página</button></>}{compact && <details className="relative"><summary className={button}>Mais</summary><div className="absolute right-0 z-20 mt-1 grid w-44 gap-2 rounded-lg border border-gray-700 bg-[#111111] p-2"><button className={button} type="button" onClick={() => setZoom(1)}>100%</button><button className={button} type="button" aria-pressed={pan} onClick={() => setPan(value => !value)}>Mover página</button></div></details>}<output aria-label="Zoom do editor livre" className="min-w-10 text-center text-xs text-gray-400">{percent}%</output></div></div>
    {error && <p role="alert" className="p-3 text-sm text-red-300">{error}</p>}
    {!resources && !error && <p role="status" className="p-3 text-sm text-gray-400">Preparando página e fontes…</p>}
    <div ref={frame} {...gestures} className="pdf-touch-viewport h-[min(68dvh,760px)] min-h-80 max-w-full overflow-auto rounded-lg bg-[#22252d]" onContextMenu={event => { if (!onMenu) return; event.preventDefault(); if (!busy && canvas.current) onMenu({ x: event.clientX, y: event.clientY }, canvas.current); }}>
      <div className="flex min-h-full items-center justify-center p-3" style={{ minWidth: pixels.width * scale + 24 }}>
        <canvas ref={canvas} aria-label="Página editável" role="img" tabIndex={0} data-testid="free-pdf-canvas" className="shrink-0 touch-none bg-white shadow-xl outline-none focus:ring-2 focus:ring-pink-400" style={{ width: pixels.width * scale, height: pixels.height * scale, visibility: resources ? 'visible' : 'hidden', cursor: pan ? 'grab' : drag.current ? 'grabbing' : 'default' }}
          onContextMenu={event => {
            if (!onMenu) return; event.preventDefault(); event.stopPropagation(); if (busy) return;
            const layer = [...page.layers].reverse().find(layer => hitFreePdfLayer(point(event), layer));
            onMenu({ x: event.clientX, y: event.clientY }, event.currentTarget, layer?.id);
          }}
          onKeyDown={event => {
            if (!onMenu || busy || !(event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) return;
            event.preventDefault(); event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect();
            onMenu({ x: Math.max(8, rect.left) + 16, y: Math.max(8, rect.top) + 16 }, event.currentTarget, selected);
          }}
          onPointerDown={event => {
            if (!resources || busy || event.button !== 0) return; event.preventDefault(); event.currentTarget.focus({ preventScroll: true });
            if (pan) { panning.current = { x: event.clientX, y: event.clientY, left: frame.current!.scrollLeft, top: frame.current!.scrollTop }; event.currentTarget.setPointerCapture(event.pointerId); return; }
            const p = point(event), current = page.layers.find(layer => layer.id === selected), local = current && imageLocalPoint(p, current), box = current && layerBox(current);
            const resize = Boolean(current && !current.locked && local && Math.abs(local.x - box!.width) < (event.pointerType === 'touch' ? 28 : 14) / scale && Math.abs(local.y - box!.height) < (event.pointerType === 'touch' ? 28 : 14) / scale);
            const layer = resize ? current : [...page.layers].reverse().find(layer => {
              if (hitFreePdfLayer(p, layer)) return true;
              if (event.pointerType !== 'touch') return false;
              const local = imageLocalPoint(p, layer), box = layerBox(layer), radius = 12 / scale;
              return local.x >= -radius && local.y >= -radius && local.x <= box.width + radius && local.y <= box.height + radius;
            });
            onSelect(layer?.id); if (!layer || layer.locked) return;
            drag.current = { layer, point: p, resize }; event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            if (panning.current) { frame.current!.scrollLeft = panning.current.left + panning.current.x - event.clientX; frame.current!.scrollTop = panning.current.top + panning.current.y - event.clientY; return; }
            const operation = drag.current; if (!operation || busy) return; const p = point(event), layer = operation.layer, box = layerBox(layer); let next;
            if (!operation.resize) next = { ...box, x: box.x + p.x - operation.point.x, y: box.y + p.y - operation.point.y };
            else {
              const local = imageLocalPoint(p, layer), start = imageLocalPoint(operation.point, layer);
              let width = Math.max(1, box.width + local.x - start.x), height = Math.max(1, box.height + local.y - start.y);
              const preserve = layer.type === 'barcode' || (layer.type === 'image' && layer.keepRatio !== event.shiftKey);
              if (preserve) { const ratio = Math.max(1 / box.width, 1 / box.height, (width * box.width + height * box.height) / (box.width ** 2 + box.height ** 2)); const limited = Math.min(ratio, pixels.width / box.width, pixels.height / box.height); width = box.width * limited; height = box.height * limited; }
              const angle = layer.type === 'text' ? 0 : layer.rotation * Math.PI / 180, dx = (width - box.width) / 2, dy = (height - box.height) / 2;
              next = { x: box.x + dx * Math.cos(angle) - dy * Math.sin(angle) - dx, y: box.y + dx * Math.sin(angle) + dy * Math.cos(angle) - dy, width, height };
            }
            const updated = withLayerBox(layer, clampLayerBox(next, page)); operation.latest = updated; setPreview(updated);
          }}
          onPointerUp={event => { panning.current = undefined; const operation = drag.current; drag.current = undefined; setPreview(undefined); if (operation?.latest) onChange(operation.latest); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
          onPointerCancel={() => { panning.current = undefined; drag.current = undefined; setPreview(undefined); }}
          onDoubleClick={event => { const layer = [...page.layers].reverse().find(layer => hitFreePdfLayer(point(event), layer)); if (layer?.type === 'text' && !layer.locked) onEditText(layer.id); }} />
      </div>
    </div>
    <p className="p-1 text-xs text-gray-400"><span hidden={!compact}>Use dois dedos para ampliar e mover a página. Toque em um elemento para selecioná-lo; use Editar elemento para ajustar.</span><span hidden={compact}>Botão direito para ações da página e camadas. Arraste para mover; use a alça rosa para redimensionar. Duplo clique no texto para editar. Setas movem o elemento; Shift + seta move mais.</span></p>
  </section>;
}
