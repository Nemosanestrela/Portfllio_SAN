/* Cada imagem pode ter uma versão mobile; a original é usada como alternativa. */
(() => {
  'use strict';
  /* GALLERY_PREVIEWS_START */
  const previewVariants={"assets/uploads/cross_folded_flyer_mockup_3-142d3e20-8b58-4e54-badc-ea2657d831dc.png":[{"src":"assets/gallery/preview-2377ee275887b5bd-1600.png","width":1600,"height":1200},{"src":"assets/gallery/preview-2377ee275887b5bd-2400.png","width":2400,"height":1800}],"assets/uploads/flyer_mockup_fom_capivara-c28415d3-de1b-493a-971b-6700d41b57f5.png":[{"src":"assets/gallery/preview-459bc6da042b23b6-1600.png","width":1600,"height":1200},{"src":"assets/gallery/preview-459bc6da042b23b6-2400.png","width":2400,"height":1800}]};
  /* GALLERY_PREVIEWS_END */
  const lockedPreviews={"assets/uploads/buds-texture-vfogo-c533313e-8051-4aa9-89dd-31dac015c7e6.png":"assets/gallery/locked-buds-texture-vfogo-c533313e-8051-4aa9-89dd-31dac015c7e6.jpg","assets/uploads/linhas_xadrezverme-889a8602-dbe1-4352-9a12-a704f3895210.png":"assets/gallery/locked-linhas_xadrezverme-889a8602-dbe1-4352-9a12-a704f3895210.jpg","assets/uploads/4-43732018-3a09-41ae-81de-21b110dc2d23.png":"assets/gallery/locked-4-43732018-3a09-41ae-81de-21b110dc2d23.jpg"};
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
