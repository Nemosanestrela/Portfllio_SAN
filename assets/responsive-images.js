/* Cada imagem pode ter uma versão mobile; a original é usada como alternativa. */
(() => {
  'use strict';
  /* GALLERY_PREVIEWS_START */
  const previewVariants={}
  /* GALLERY_PREVIEWS_END */
  const lockedPreviews={};
  const mobile = window.matchMedia('(max-width: 768px)');
  function select(item) {
    if (!item || !mobile.matches || !item.mobile?.src) return item || {};
    return {
      src: item.mobile.src,
      width: item.mobile.width || item.width,
      height: item.mobile.height || item.height,
      alt: item.mobile.alt || item.alt || '',
    };
  }
  function selectPreview(item,width,height,pixelRatio=window.devicePixelRatio||1){
    const source=select(item);if(!mobile.matches)return source;
    const variants=previewVariants[source.src];if(!variants?.length||!source.width||!source.height)return source;
    const needed=Math.max(width,height*source.width/source.height)*Math.max(1,pixelRatio)*1.15;
    const variant=variants.find(image=>image.width>=needed);return variant?{...source,...variant}:source;
  }
  window.SanResponsiveImage = Object.freeze({ select,selectPreview, selectLocked: item => { const source=select(item); return {...source,src:lockedPreviews[source.src]||source.src}; }, isMobile: () => mobile.matches });
})();
