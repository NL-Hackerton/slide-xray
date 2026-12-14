// Loads @aiden0z/pptx-renderer (and its ECharts dependency) on demand so the landing page
// paints from the small main chunk.
import type * as Renderer from '@aiden0z/pptx-renderer';
import type { PresentationData, SlideHandle } from '@aiden0z/pptx-renderer';

type RendererModule = typeof Renderer;

let loading: Promise<RendererModule> | null = null;

export function loadRenderer(): Promise<RendererModule> {
  loading ??= import('@aiden0z/pptx-renderer');
  return loading;
}

export interface RenderedDeck {
  /** Intrinsic slide size in CSS pixels. */
  width: number;
  height: number;
  slideCount: number;
  /** Render one slide; the returned handle's element is sized width x height. */
  render(index: number): SlideHandle | null;
  dispose(): void;
}

export async function openDeck(bytes: Uint8Array): Promise<RenderedDeck> {
  const mod = await loadRenderer();
  const files = await mod.parseZip(bytes.slice().buffer, mod.RECOMMENDED_ZIP_LIMITS);
  const pres: PresentationData = mod.buildPresentation(files, { lazySlides: true });
  const mediaUrlCache = new Map<string, string>();
  return {
    width: pres.width,
    height: pres.height,
    slideCount: pres.slides.length,
    render(index) {
      const slide = pres.slides[index];
      if (!slide) return null;
      // externalMedia 'block': linked (non-embedded) images would otherwise be fetched from the web.
      // pdfjs false: no attempt to load PDF.js for EMF previews.
      return mod.renderSlide(pres, slide, { externalMedia: 'block', pdfjs: false, mediaUrlCache });
    },
    dispose() {
      for (const url of mediaUrlCache.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      mediaUrlCache.clear();
    },
  };
}
