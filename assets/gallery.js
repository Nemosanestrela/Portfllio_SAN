(function () {
  'use strict';

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const modulo = (value, count) => ((value % count) + count) % count;
  const hash = (column, row, salt) => {
    let value = Math.imul(column ^ salt, 374761393) ^ Math.imul(row, 668265263);
    value = Math.imul(value ^ (value >>> 13), 1274126177);
    return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
  };
  const stringHash = value => {
    let result = 2166136261;
    for (const character of String(value)) result = Math.imul(result ^ character.charCodeAt(0), 16777619);
    return result | 0;
  };

  // Keep large originals out of mobile compositing textures. Resize static previews off
  // the main thread, share them between recycled cells, and keep GIFs animated.
  class MobilePreviews {
    constructor() {
      this.entries = new Map();
      this.pending = new Map();
      this.sequence = 0;
      this.worker = null;
      this.queue = [];
      this.active = false;
      this.disposed = false;
      if (!window.Worker || !window.OffscreenCanvas || !window.createImageBitmap) return;
      const workerMain = () => {
        const queue = []; let active = 0;
        const run = async ({ id, source, size }) => {
          let bitmap;
          try {
            const response = await fetch(source); if (!response.ok) throw new Error('preview');
            const blob = await response.blob();
            if (!/image\/(png|jpeg|webp)/.test(blob.type)) throw new Error('animated or unsupported');
            bitmap = await createImageBitmap(blob, { resizeWidth: size, resizeQuality: 'high' });
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
            canvas.getContext('2d').drawImage(bitmap, 0, 0);
            const preview = await canvas.convertToBlob({ type: 'image/png' });
            postMessage({ id, preview });
          } catch (_) { postMessage({ id }); }
          finally { bitmap?.close(); active--; drain(); }
        };
        const drain = () => { if (!active && queue.length) { active++; run(queue.shift()); } };
        onmessage = ({ data }) => { queue.push(data); drain(); };
      };
      const url = URL.createObjectURL(new Blob(['(' + workerMain.toString() + ')()'], { type: 'text/javascript' }));
      try {
        this.worker = new Worker(url);
        this.worker.onmessage = ({ data }) => {
          const request = this.pending.get(data.id); if (!request) return;
          this.pending.delete(data.id);
          request.resolve(data.preview ? URL.createObjectURL(data.preview) : request.source);
        };
        this.worker.onerror = event => { event.preventDefault(); this._stopWorker(); };
      } catch (_) { this.worker = null; }
      finally { URL.revokeObjectURL(url); }
    }
    get(source, width, originalWidth) {
      const size = Math.min(960, Math.ceil(width * Math.min(window.devicePixelRatio || 1, 3) / 160) * 160);
      if (this.disposed || originalWidth <= size * 1.25 || /\.gif(?:[?#]|$)/i.test(source)) return Promise.resolve(source);
      const key = source + ':' + size;
      if (!this.entries.has(key)) {
        const id = ++this.sequence;
        const entry = { url: null };
        entry.promise = new Promise(resolve => {
          if(this.worker){
            this.pending.set(id, { resolve, source });
            this.worker.postMessage({ id, source: new URL(source, document.baseURI).href, size });
          }else{this.queue.push({resolve,source,size});this._drain();}
        }).then(url => { entry.url = url; return url; });
        this.entries.set(key, entry);
      }
      return this.entries.get(key).promise;
    }
    async _drain() {
      // Safari without worker canvases still gets shared, smaller textures. Decode
      // one source at a time, then yield the encoding instead of blocking a drag.
      if(this.active||this.disposed||!this.queue.length)return;
      this.active=true;
      const {resolve,source,size}=this.queue.shift(),image=new Image(),canvas=document.createElement('canvas');
      image.decoding='async';
      let url=source;
      try{
        await new Promise((loaded,failed)=>{image.onload=loaded;image.onerror=failed;image.src=source;});
        if(image.decode)await image.decode();
        if(!this.disposed){
          canvas.width=size;canvas.height=Math.max(1,Math.round(image.naturalHeight*size/image.naturalWidth));
          canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
          const blob=await new Promise(done=>canvas.toBlob(done,'image/png'));
          if(blob&&!this.disposed)url=URL.createObjectURL(blob);
        }
      }catch(_){/* A preview failure must never prevent opening the original. */}
      finally{image.onload=image.onerror=null;image.src='';canvas.width=canvas.height=1;resolve(url);this.active=false;this._drain();}
    }
    _stopWorker() {
      this.worker?.terminate(); this.worker = null;
      for (const request of this.pending.values()) request.resolve(request.source);
      this.pending.clear();
    }
    destroy() {
      this.disposed = true;
      this._stopWorker();
      for(const request of this.queue)request.resolve(request.source);
      this.queue.length=0;
      for (const entry of this.entries.values()) if (entry.url?.startsWith('blob:')) URL.revokeObjectURL(entry.url);
      this.entries.clear();
    }
  }

  class SanGallery {
    constructor(root, options) {
      if (!(root instanceof HTMLElement)) throw new TypeError('A galeria precisa de um elemento raiz.');
      const settings = options || {};
      this.root = root;
      this.desktopLab = window.SanSiteSettings?.normalizeLab(settings.lab);
      this.categoryIds=new Set(['all',...(settings.categories||window.SanSiteSettings.normalizeCategories()).map(item=>item.id)]);
      this.plane = root.querySelector('#galleryPlane');
      if (!this.plane) {
        this.plane = document.createElement('div');
        this.plane.id = 'galleryPlane';
        root.append(this.plane);
      }
      this.items = Array.isArray(settings.items) ? settings.items.filter(item => item && item.src) : [];
      this.featuredProject = this.items.find(item => item.id === settings.featuredProjectId);
      this.filteredItems = this.items.slice();
      this.onOpen = typeof settings.onOpen === 'function' ? settings.onOpen : function () {};
      this.onChange = typeof settings.onChange === 'function' ? settings.onChange : function () {};
      this.category = 'all';
      this.mode = ['grid','list'].includes(settings.initialMode) ? settings.initialMode : 'free';
      this.interacted = false;
      this.paused = false;
      this.destroyed = false;
      this.frame = 0;
      this.lastFrame = 0;
      this.pointer = null;
      this.suppressClickUntil = 0;
      this.camera = { x: 0, y: 0 };
      this.target = { x: 0, y: 0 };
      this.velocity = { x: 0, y: 0 };
      this.motion = { x: 0, y: 0 };
      this.focus = { x: 0, y: 0 };
      this.cards = [];
      this.cardRecords = new WeakMap();
      this.mobilePreviews = null;
      this.width = 0;
      this.height = 0;
      this.pixelRatio = window.devicePixelRatio || 1;
      this.motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = this.motionQuery.matches;
      this.originalTouchAction = root.style.touchAction;
      this.hadTabIndex = root.hasAttribute('tabindex');
      if (!this.hadTabIndex) root.tabIndex = 0;

      this.handlePointerDown = this._onPointerDown.bind(this);
      this.handlePointerMove = this._onPointerMove.bind(this);
      this.handlePointerUp = this._onPointerUp.bind(this);
      this.handlePointerCancel = this._onPointerCancel.bind(this);
      this.handleClick = this._onClick.bind(this);
      this.handleWheel = this._onWheel.bind(this);
      this.handleKeyDown = this._onKeyDown.bind(this);
      this.handleScroll = () => {
        if(this.mode!=='list')return;
        if(this.listLayout?.mobile&&this.listMotion){
          if(Math.abs(this.root.scrollTop-this.listWrittenScroll)<1)return;
          this.listMotion={position:this.root.scrollTop,velocity:0,phase:'idle',target:null};
        }
        this._markInteracted();this._requestFrame();
      };
      this.handleDragStart = event => event.preventDefault();
      this.handleVisibility = () => {
        if (document.hidden) this._stopFrame();
        else {
          this.lastFrame = 0;
          this._requestFrame();
        }
      };
      this.handleMotionChange = event => {
        this.reducedMotion = event.matches;
        this.velocity.x = this.velocity.y = 0;
        this.motion.x = this.motion.y = 0;
        this.camera.x = this.target.x;
        this.camera.y = this.target.y;
        this._requestFrame();
      };
      this.root.addEventListener('pointerdown', this.handlePointerDown);
      this.root.addEventListener('click', this.handleClick);
      if (this.mode === 'free') this.root.addEventListener('wheel', this.handleWheel, { passive: false });
      this.root.addEventListener('keydown', this.handleKeyDown);
      this.root.addEventListener('scroll', this.handleScroll, {passive:true});
      this.root.addEventListener('dragstart', this.handleDragStart);
      document.addEventListener('visibilitychange', this.handleVisibility);
      this.motionQuery.addEventListener('change', this.handleMotionChange);
      this.root.classList.toggle('is-grid', this.mode === 'grid');
      this.root.classList.toggle('is-list', this.mode === 'list');
      this.root.style.touchAction = this.mode !== 'free' ? 'pan-y' : 'none';
      this.resizeObserver = new ResizeObserver(() => this._layout());
      this.resizeObserver.observe(this.root);
      this._layout(true);
      queueMicrotask(() => { if (!this.destroyed) this._notify(); });
    }

    setDesktopLab(value) {
      const next=window.SanSiteSettings?.normalizeLab(value),previous=this.desktopLab;
      this.desktopLab=next;
      if(this.width>768&&(previous?.enabled!==next?.enabled||previous?.coverSize!==next?.coverSize||previous?.spacing!==next?.spacing))this._layout(true);
    }

    setCategory(value) {
      const next = this.categoryIds.has(value) ? value : 'all';
      if (next === this.category || this.destroyed) return;
      this._cancelPointer();
      this.category = next;
      this.filteredItems = this.items.filter(item => next === 'all' || (item.categoryIds||[item.category]).includes(next));
      this.velocity.x = this.velocity.y = 0;
      this.motion.x = this.motion.y = 0;
      this.camera.x = this.camera.y = this.target.x = this.target.y = 0;
      this.focus.x = this.focus.y = 0;
      this.listMotion=null;
      this.root.scrollTop = 0;
      this._buildCards();
      this._notify();
      this._requestFrame();
    }

    setMode(value) {
      const next = ['grid','list'].includes(value) ? value : 'free';
      if (next === this.mode || this.destroyed) return;
      this._cancelPointer();
      this._stopFrame();
      this.velocity.x = this.velocity.y = 0;
      this.motion.x = this.motion.y = 0;
      this.target.x = this.camera.x;
      this.target.y = this.camera.y;
      this.mode = next;
      this.listMotion=null;
      this.root.style.removeProperty('overflow-y');
      clearTimeout(this.listWheelTimer);
      if (next !== 'free') this.root.removeEventListener('wheel', this.handleWheel);
      else this.root.addEventListener('wheel', this.handleWheel, { passive: false });
      this.root.classList.toggle('is-grid', next === 'grid');
      this.root.classList.toggle('is-list', next === 'list');
      this.root.style.touchAction = next !== 'free' ? 'pan-y' : 'none';
      this.root.scrollTop = 0;
      this._layout(true);
      this._notify();
    }

    setPaused(value) {
      const next = Boolean(value);
      if (next === this.paused || this.destroyed) return;
      this.paused = next;
      if (next) {
        this._cancelPointer();
        this.velocity.x = this.velocity.y = 0;
        this.motion.x = this.motion.y = 0;
        for (const card of this.cards) card.vx = card.vy = 0;
        this.target.x = this.camera.x;
        this.target.y = this.camera.y;
        this._stopFrame();
        if(this.listMotion){this.listMotion.velocity=0;this.listMotion.phase='idle';}
        clearTimeout(this.listWheelTimer);
      } else {
        this.lastFrame = 0;
        this._requestFrame();
      }
    }

    getVisibleCard(id) {
      const rootRect = this.root.getBoundingClientRect();
      let result = null;
      let nearest = Infinity;
      for (const card of this.cards) {
        if (!card.item || String(card.item.id) !== String(id) || card.button.style.visibility === 'hidden') continue;
        const origin = this._cardOrigin(card);
        const { rect } = origin;
        if (rect.right <= rootRect.left || rect.left >= rootRect.right || rect.bottom <= rootRect.top || rect.top >= rootRect.bottom) continue;
        const distance = Math.hypot(rect.left + rect.width / 2 - rootRect.left - rootRect.width / 2, rect.top + rect.height / 2 - rootRect.top - rootRect.height / 2);
        if (distance < nearest) {
          nearest = distance;
          result = origin;
        }
      }
      return result;
    }

    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this._cancelPointer();
      this._stopFrame();
      this.mobilePreviews?.destroy();
      this.resizeObserver.disconnect();
      this.root.removeEventListener('pointerdown', this.handlePointerDown);
      this.root.removeEventListener('click', this.handleClick);
      this.root.removeEventListener('wheel', this.handleWheel);
      this.root.removeEventListener('keydown', this.handleKeyDown);
      this.root.removeEventListener('scroll', this.handleScroll);
      this.root.removeEventListener('dragstart', this.handleDragStart);
      document.removeEventListener('visibilitychange', this.handleVisibility);
      this.motionQuery.removeEventListener('change', this.handleMotionChange);
      this.root.classList.remove('is-grid', 'is-list', 'is-dragging');
      this.root.style.touchAction = this.originalTouchAction;
      this.root.style.removeProperty('overflow-y');
      clearTimeout(this.listWheelTimer);
      this.root.style.removeProperty('--card-width');
      this.plane.style.removeProperty('--mobile-grid-card-width');
      this.plane.style.removeProperty('--mobile-grid-bottom-padding');
      this.plane.style.removeProperty('height');
      if (!this.hadTabIndex) this.root.removeAttribute('tabindex');
      this.plane.replaceChildren();
      this.cards = [];
    }

    _notify() {
      this.onChange({ category: this.category, mode: this.mode, uniqueCount: this.filteredItems.length, interacted: this.interacted });
    }

    _markInteracted() {
      if (!this.interacted) {
        this.interacted = true;
        this._notify();
      }
    }

    _layout(force) {
      if (this.destroyed) return;
      const width = this.root.clientWidth;
      const height = this.root.clientHeight;
      const pixelRatio = window.devicePixelRatio || 1;
      if (!width || !height) return;
      if (!force && width === this.width && height === this.height && pixelRatio === this.pixelRatio) return;
      // Mobile browser controls resize the viewport inside a screen of stable height.
      const poolHeight = width <= 768 && window.matchMedia('(pointer: coarse)').matches
        ? Math.max(height, window.screen.height)
        : height;
      const canKeepCards = !force && width <= 768 && width === this.width && pixelRatio === this.pixelRatio &&
        (this.mode !== 'free' || Math.ceil(poolHeight / this.spacingY) + 4 === this.rows);
      if (canKeepCards) {
        const offsetY = (height - this.height) / 2;
        this.height = height;
        if (this.mode === 'free') {
          this.camera.y += offsetY;
          this.target.y += offsetY;
          this.lastFrame = 0;
          this._requestFrame();
        }
        if (this.mode === 'list') this._layoutList();
        return;
      }
      this.width = width;
      this.height = height;
      this.pixelRatio = pixelRatio;
      this.cardWidth = width < 600 ? 200.2 : width < 1000 ? 247 : 299;
      this.cardHeight = this.cardWidth * 1340 / 1080 + 42;
      this.gapX = width < 600 ? 121.6 : 224;
      this.gapY = width < 600 ? 115.2 : 179.2;
      if(width>768&&this.desktopLab?.enabled){
        this.cardWidth*=this.desktopLab.coverSize/100;
        this.cardHeight=this.cardWidth*1340/1080+42;
        this.gapX*=this.desktopLab.spacing/100;
        this.gapY*=this.desktopLab.spacing/100;
      }
      this.spacingX = this.cardWidth + this.gapX;
      this.spacingY = this.cardHeight + this.gapY;
      this.columns = Math.ceil(width / this.spacingX) + 4;
      this.rows = Math.ceil(poolHeight / this.spacingY) + 4;
      this.root.style.setProperty('--card-width', this.cardWidth + 'px');
      this._buildCards();
      this._measureGridGeometry();
      if (this.mode === 'free') this._render(16.667, true);
      this._requestFrame();
    }

    _measureGridGeometry() {
      this.plane.style.removeProperty('--mobile-grid-card-width');
      this.plane.style.removeProperty('--mobile-grid-bottom-padding');
      if (this.mode !== 'grid' || !window.SanResponsiveImage.isMobile()) return;

      // Keep the fitted grid stable while the browser bars or safe area resize.
      const style = getComputedStyle(this.plane);
      const [columnWidth] = style.gridTemplateColumns.split(' ');
      if (!columnWidth.endsWith('px')) return;
      const bottomPadding = style.paddingBottom;
      this.plane.style.setProperty('--mobile-grid-card-width', columnWidth);
      this.plane.style.setProperty('--mobile-grid-bottom-padding', bottomPadding);
    }

    _makeCard(item) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'gallery-card';
      const media = document.createElement('span');
      media.className = 'gallery-card-media';
      const image = document.createElement('img');
      image.draggable = false;
      image.decoding = 'async';
      image.loading = this.mode !== 'free' ? 'lazy' : 'eager';
      const lockMessage = document.createElement('span');
      lockMessage.className = 'card-lock-message';
      lockMessage.setAttribute('aria-hidden', 'true');
      lockMessage.hidden = true;
      lockMessage.textContent = 'Em atualização';
      media.append(image, lockMessage);
      const caption = document.createElement('span');
      caption.className = 'gallery-card-caption';
      caption.setAttribute('aria-hidden', 'true');
      const category = document.createElement('span');
      category.className = 'card-category';
      const title = document.createElement('span');
      title.className = 'card-title';
      caption.append(category, title);
      button.append(media, caption);
      const card = { button, media, image, lockMessage, category, title, item: null, source: null, requestedSource: null, column: null, row: null, x: 0, y: 0, vx: 0, vy: 0, width: this.cardWidth, height: this.cardHeight, scale: 1, imageVersion: 0, rotation: 0, visible: false };
      this.cardRecords.set(button, card);
      if (item) {
        this._setCardItem(card, item);
        const itemSeed = stringHash(item.id || item.src);
        card.scale = 1;
        button.style.width = '100%';
        button.style.setProperty('--card-intro-delay', Math.round(hash(itemSeed, 0, 1123) * 900) + 'ms');
      }
      return card;
    }

    _setCardItem(card, item) {
      card.item = item;
      card.button.dataset.id = String(item.id);
      card.button.dataset.category = item.category || '';
      const locked = item.locked === true;
      card.button.classList.toggle('is-locked', locked);
      card.button.setAttribute('aria-label', (item.title || item.categoryLabel || 'Projeto') + (locked ? ' — em atualização' : ' — ampliar projeto'));
      if (locked) card.button.setAttribute('aria-disabled', 'true');
      else card.button.removeAttribute('aria-disabled');
      card.lockMessage.hidden = !locked;
      const source = window.SanResponsiveImage.select(item);
      card.source = source.src;
      if (this.mode === 'grid') this._loadCardImage(card, source.src);
      card.image.alt = source.alt || item.title || 'Imagem do projeto';
      card.image.width = source.width || 1080;
      card.image.height = source.height || 1340;
      card.category.textContent = item.categoryLabel || item.category || '';
      card.title.textContent = item.title || '';
    }

    _loadCardImage(card, source) {
      const image = card.image;
      card.requestedSource = source;
      if (this.mode !== 'free') {
        image.src = source;
        return;
      }
      const version = ++card.imageVersion;
      let decoding = false;
      card.button.style.opacity = '0';
      const reveal = async () => {
        if (decoding) return;
        decoding = true;
        if (typeof image.decode === 'function') {
          try { await image.decode(); } catch (_) { /* Keep a loaded image usable if decoding is unavailable. */ }
        }
        if (this.destroyed || version !== card.imageVersion) return;
        card.button.style.removeProperty('opacity');
        image.onload = image.onerror = null;
      };
      const failed = () => {
        if (this.destroyed || version !== card.imageVersion) return;
        card.button.style.removeProperty('opacity');
        image.onload = image.onerror = null;
      };
      const assign = url => {
        if (this.destroyed || version !== card.imageVersion || !card.button.isConnected) return;
        image.onload = reveal;
        image.onerror = failed;
        image.src = url;
        if (image.complete && image.naturalWidth) reveal();
      };
      if (this.width <= 768) {
        this.mobilePreviews ||= new MobilePreviews();
        this.mobilePreviews.get(source, Math.max(card.width,this.cardWidth*1.4), Number(image.getAttribute('width'))).then(assign);
      } else assign(source);
    }

    _buildCards() {
      this.cards = [];
      this.cardRecords = new WeakMap();
      const fragment = document.createDocumentFragment();
      const gridItems = this.mode !== 'free' ? this.filteredItems.slice() : null;
      const featuredIndex = gridItems?.indexOf(this.featuredProject) ?? -1;
      if (featuredIndex > 0) gridItems.unshift(...gridItems.splice(featuredIndex, 1));
      const count = !this.filteredItems.length ? 0 : this.mode !== 'free' ? this.filteredItems.length : this.columns * this.rows;
      for (let index = 0; index < count; index++) {
        const card = this._makeCard(gridItems?.[index] || null);
        if (this.mode === 'free') {
          card.button.style.visibility = 'hidden';
          card.button.tabIndex = -1;
        }
        this.cards.push(card);
        fragment.append(card.button);
      }
      this.plane.replaceChildren(fragment);
      if (this.mode === 'list') this._layoutList();
      else this.plane.style.removeProperty('height');
      this.root.classList.toggle('is-empty', count === 0);
      const emptyMessage = this.root.querySelector('#galleryEmpty');
      if (emptyMessage) {
        emptyMessage.hidden = count > 0;
        emptyMessage.textContent = this.items.length ? 'Nenhum projeto nesta categoria.' : 'Nenhum projeto adicionado ainda.';
      }
    }

    _layoutList() {
      const mobile=this.width<600,header=document.querySelector('.site-header'),gutter=header?parseFloat(getComputedStyle(header).left)||24:24;
      const baseWidth=Math.max(160,Math.min(1100,this.width-gutter*2));
      const width=Math.min(baseWidth*1.15*1.22,this.width-24)*(mobile?1:.8)*.95;
      const top=mobile?172:190,bottom=mobile?120:130,available=Math.max(160,this.height-top-bottom);
      const height=Math.min(Math.min(baseWidth/(mobile?1.35:1.6),available)*1.15*(mobile?1.5:1)*1.4,Math.max(160,this.height-(mobile?180:140)))*(mobile?1:.8);
      const previousLayout=this.listLayout,previousMotion=this.listMotion;
      const previousProgress=previousMotion&&previousLayout?previousMotion.position/previousLayout.step:null;
      this.listLayout={width,height,x:(this.width-width)/2,y:Math.max(72,(this.height-height)/2),step:mobile?Math.max(320,height*.9):Math.max(360,this.height*1.12),peek:(mobile?18*.91*.9:24)*1.15,mobile};
      this.root.style.touchAction=mobile?'none':'pan-y';
      this.root.style.overflowY=mobile?'hidden':'';
      this.root.removeEventListener('wheel',this.handleWheel);if(mobile)this.root.addEventListener('wheel',this.handleWheel,{passive:false});
      this.plane.style.setProperty('--list-caption-left',(mobile?20:this.listLayout.y<180?Math.max(30,gutter+60-this.listLayout.x):30)+'px');
      this.plane.style.height=(this.height+Math.max(0,this.cards.length-1)*this.listLayout.step)+'px';
      for(const [index,card]of this.cards.entries()){
        card.width=width;card.height=height;card.button.style.width=width+'px';card.button.style.height=height+'px';card.button.style.zIndex=this.cards.length-index;
      }
      if(mobile){
        const ratio=previousLayout?this.listLayout.step/previousLayout.step:1;
        this.listMotion=previousMotion?{...previousMotion,position:previousProgress*this.listLayout.step,velocity:previousMotion.velocity*ratio,target:previousMotion.target===null?null:previousMotion.target*ratio,dragTarget:Number.isFinite(previousMotion.dragTarget)?previousMotion.dragTarget*ratio:null}:{position:this.root.scrollTop,velocity:0,phase:'idle',target:null};
        if(this.pointer?.kind==='list'){this.pointer.startPosition*=ratio;this.pointer.samples.forEach(sample=>sample.position*=ratio);}
        this._writeListPosition();
      }else{this.listMotion=null;this.listProgress=clamp(this.root.scrollTop/this.listLayout.step,0,Math.max(0,this.cards.length-1));}
      this._renderList();
    }

    _renderList() {
      if(!this.listLayout)return;
      const {x,y,height,peek,mobile}=this.listLayout,progress=this.listProgress||0,scroll=this.root.scrollTop,smooth=value=>{const t=clamp(value,0,1);return t*t*(3-2*t);};
      const max=Math.max(0,this.cards.length-1)*this.listLayout.step,position=this.listMotion?.position||0;
      const edge=mobile?(position<0?60*Math.log1p(-position/120):position>max?-60*Math.log1p((position-max)/120):0):0;
      for(const [index,card]of this.cards.entries()){
        const distance=index-progress,exit=clamp(-distance,0,mobile?1.15:1),future=Math.max(0,distance);
        const visible=distance>-(mobile?1.15:1)&&distance<3.25;
        const delay=mobile?.015:.18,travel=mobile?.785:.62;
        const depth=future>=1?future:1-smooth((1-future-delay)/travel);
        const lift=distance<0?smooth((exit-delay)/travel)+(mobile?.2*smooth((exit-.8)/.35):0):0;
        const shrink=mobile?.05:.035,sizeDepth=Math.min(depth,3);
        const scale=1-sizeDepth*shrink;
        const offset=depth*peek+sizeDepth*height*shrink-lift*(height+peek*2);
        const visibility=visible?'visible':'hidden';if(card.button.style.visibility!==visibility)card.button.style.visibility=visibility;
        const tabIndex=visible?0:-1;if(card.button.tabIndex!==tabIndex)card.button.tabIndex=tabIndex;
        const pointerEvents=visible&&exit<.8?'auto':'none';if(card.button.style.pointerEvents!==pointerEvents)card.button.style.pointerEvents=pointerEvents;
        if(!visible)continue;
        if(card.requestedSource!==card.source)this._loadCardImage(card,card.source);
        card.button.style.setProperty('--stack-shade',(Math.min(depth,1)*.28+clamp(depth-1,0,2)*.08).toFixed(4));
        card.button.style.opacity=String((1-smooth((exit-.8)/(mobile?.35:.2)))*(1-smooth((future-2)/1.2)));
        card.button.style.transform=`translate3d(${x.toFixed(3)}px,${(scroll+y+offset+edge).toFixed(3)}px,0) scale(${scale.toFixed(5)})`;
      }
      this.listDrawPosition=mobile?this.listMotion?.position:null;
    }

    _tickList(time) {
      this.frame=0;if(this.mode!=='list'||this.paused||this.destroyed)return;
      if(this.listLayout.mobile){this._tickMobileList(time);return;}
      // Exponential following is stable with elapsed time, including slower WebKit frames.
      const delta=this.lastFrame?clamp(time-this.lastFrame,1,250):16.667;this.lastFrame=time;
      const target=clamp(this.root.scrollTop/this.listLayout.step,0,Math.max(0,this.cards.length-1));
      this.listProgress+=(target-this.listProgress)*(this.reducedMotion?1:1-Math.exp(-delta/60));
      const moving=Math.abs(target-this.listProgress)>.0005;
      if(!moving)this.listProgress=target;
      this._renderList();if(moving)this._requestFrame();else this.lastFrame=0;
    }

    _writeListPosition(){
      const max=Math.max(0,this.cards.length-1)*this.listLayout.step;
      this.root.scrollTop=clamp(this.listMotion.position,0,max);this.listWrittenScroll=this.root.scrollTop;
      this.listProgress=clamp(this.listMotion.position/this.listLayout.step,0,Math.max(0,this.cards.length-1));
    }

    _snapMobileList(){
      const motion=this.listMotion,max=Math.max(0,this.cards.length-1)*this.listLayout.step;
      motion.target=clamp(Math.round(motion.position/this.listLayout.step)*this.listLayout.step,0,max);motion.phase='snap';
      if(this.reducedMotion){motion.position=motion.target;motion.velocity=0;motion.phase='idle';}
      this._requestFrame();
    }

    _tickMobileList(time){
      const motion=this.listMotion;if(!motion)return;
      const dt=this.lastFrame?clamp(time-this.lastFrame,1,250):16.667;this.lastFrame=time;
      const max=Math.max(0,this.cards.length-1)*this.listLayout.step;
      if(!this.pointer&&this.reducedMotion&&motion.phase!=='idle'){motion.position=motion.target??clamp(Math.round(motion.position/this.listLayout.step)*this.listLayout.step,0,max);motion.velocity=0;motion.phase='idle';}
      const snapping=motion.phase==='snap';
      const tracking=this.pointer?.kind==='list'&&this.pointer.dragging&&Number.isFinite(motion.dragTarget);
      if(tracking){
        if(this.reducedMotion){motion.position=motion.dragTarget;motion.velocity=0;}
        else{const frequency=.06,difference=motion.position-motion.dragTarget,c=motion.velocity+frequency*difference,decay=Math.exp(-frequency*dt);motion.position=motion.dragTarget+(difference+c*dt)*decay;motion.velocity=(motion.velocity-frequency*c*dt)*decay;}
        if(Math.abs(motion.position-motion.dragTarget)<.04&&Math.abs(motion.velocity)<.002){motion.position=motion.dragTarget;motion.velocity=0;}
      }
      if(!this.pointer&&motion.phase==='inertia'){
        const decay=Math.exp(-dt/360);motion.position+=motion.velocity*360*(1-decay);motion.velocity*=decay;
        if(motion.position<0||motion.position>max){motion.target=clamp(motion.position,0,max);motion.phase='snap';}
        else if(Math.abs(motion.velocity)<.12)this._snapMobileList();
      }
      if(!this.pointer&&snapping){
        const frequency=.0105,difference=motion.position-motion.target,c=motion.velocity+frequency*difference,decay=Math.exp(-frequency*dt);
        motion.position=motion.target+(difference+c*dt)*decay;motion.velocity=(motion.velocity-frequency*c*dt)*decay;
        if(Math.abs(motion.position-motion.target)<.08&&Math.abs(motion.velocity)<.002){motion.position=motion.target;motion.velocity=0;motion.phase='idle';}
      }
      this._writeListPosition();this._renderList();
      if(tracking&&(Math.abs(motion.position-motion.dragTarget)>.04||Math.abs(motion.velocity)>.002)||!this.pointer&&motion.phase!=='idle')this._requestFrame();else this.lastFrame=0;
    }

    _startMobileList(event){
      if(this.paused||this.pointer||!event.isPrimary||event.button!==0||!this.listMotion)return;
      const motion=this.listMotion;
      clearTimeout(this.listWheelTimer);
      this.root.scrollTo({top:this.root.scrollTop,behavior:'instant'});
      // Catch the image where it was painted, using this touch as the new origin.
      if(Number.isFinite(this.listDrawPosition))motion.position=this.listDrawPosition;
      motion.dragTarget=motion.position;
      const settled=motion.phase==='idle'||motion.phase==='snap'&&Math.abs(motion.position-motion.target)<1&&Math.abs(motion.velocity)<.02;
      if(settled){if(motion.phase==='snap'){motion.position=motion.target;this._writeListPosition();}motion.phase='idle';this.suppressClickUntil=0;}
      this.pointer={kind:'list',id:event.pointerId,startY:event.clientY,startPosition:motion.position,y:event.clientY,time:event.timeStamp,dragging:false,interrupted:!settled,samples:[{position:motion.position,time:event.timeStamp}]};
      motion.velocity=0;motion.phase='idle';motion.target=null;
      window.addEventListener('pointermove',this.handlePointerMove,{passive:false});window.addEventListener('pointerup',this.handlePointerUp);window.addEventListener('pointercancel',this.handlePointerCancel);
    }

    _moveMobileList(event){
      const pointer=this.pointer,motion=this.listMotion;
      if(!pointer.dragging&&Math.abs(event.clientY-pointer.startY)<5)return;
      if(!pointer.dragging){pointer.dragging=true;this.root.setPointerCapture(event.pointerId);this._markInteracted();}
      if(event.cancelable)event.preventDefault();
      const max=Math.max(0,this.cards.length-1)*this.listLayout.step,raw=pointer.startPosition+(pointer.startY-event.clientY)*.7;
      motion.dragTarget=raw<0?-60*Math.log1p(-raw/180):raw>max?max+60*Math.log1p((raw-max)/180):raw;
      pointer.samples.push({position:motion.dragTarget,time:event.timeStamp});pointer.samples=pointer.samples.filter(sample=>event.timeStamp-sample.time<100).slice(-8);
      pointer.y=event.clientY;pointer.time=event.timeStamp;this._requestFrame();
    }

    _endMobileList(event,cancel=false){
      const pointer=this.pointer,motion=this.listMotion,samples=pointer.samples;
      const first=samples[0],last=samples.at(-1),elapsed=last.time-first.time;
      motion.velocity=!cancel&&!this.reducedMotion&&pointer.dragging&&event.timeStamp-pointer.time<80&&elapsed>0?clamp((last.position-first.position)/elapsed,-3.8,3.8):0;
      if(pointer.dragging||pointer.interrupted)this.suppressClickUntil=performance.now()+350;
      this._cancelPointer();
      if(!pointer.dragging&&!pointer.interrupted){motion.velocity=0;motion.phase='idle';return;}
      const max=Math.max(0,this.cards.length-1)*this.listLayout.step;
      if(Math.abs(motion.velocity)>=.35&&motion.position>=0&&motion.position<=max){motion.phase='inertia';this._requestFrame();}else this._snapMobileList();
    }

    _requestFrame() {
      if (this.frame || this.paused || this.destroyed || document.hidden || this.mode === 'grid') return;
      this.frame = requestAnimationFrame(time => this.mode==='list'?this._tickList(time):this._tick(time));
    }

    _stopFrame() {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.lastFrame = 0;
    }

    _tick(time) {
      this.frame = 0;
      if (this.paused || this.destroyed || document.hidden || this.mode !== 'free') return;
      const delta = this.lastFrame ? clamp(time - this.lastFrame, 1, this.width <= 768 ? 100 : 48) : 16.667;
      this.lastFrame = time;
      let moving = false;
      if (!this.pointer && !this.reducedMotion) {
        const decay = Math.exp(-delta / 360);
        const travel = this.width <= 768 ? 360 * (1 - decay) : delta;
        this.target.x += this.velocity.x * travel;
        this.target.y += this.velocity.y * travel;
        this.velocity.x *= decay;
        this.velocity.y *= decay;
        if (Math.abs(this.velocity.x) < 0.006) this.velocity.x = 0;
        if (Math.abs(this.velocity.y) < 0.006) this.velocity.y = 0;
        moving = Boolean(this.velocity.x || this.velocity.y);
      }
      const previousX = this.camera.x;
      const previousY = this.camera.y;
      const follow = this.reducedMotion ? 1 : 1 - Math.exp(-delta / (this.pointer ? 18 : 50));
      this.camera.x += (this.target.x - this.camera.x) * follow;
      this.camera.y += (this.target.y - this.camera.y) * follow;
      if (Math.abs(this.target.x - this.camera.x) < 0.02) this.camera.x = this.target.x;
      if (Math.abs(this.target.y - this.camera.y) < 0.02) this.camera.y = this.target.y;
      const motionFollow = this.reducedMotion ? 1 : 1 - Math.exp(-delta / 65);
      const motionX = this.reducedMotion ? 0 : clamp((this.camera.x - previousX) / delta, -4, 4);
      const motionY = this.reducedMotion ? 0 : clamp((this.camera.y - previousY) / delta, -4, 4);
      this.motion.x += (motionX - this.motion.x) * motionFollow;
      this.motion.y += (motionY - this.motion.y) * motionFollow;
      if (Math.abs(this.motion.x) < 0.003) this.motion.x = 0;
      if (Math.abs(this.motion.y) < 0.003) this.motion.y = 0;
      moving = Boolean(this.motion.x || this.motion.y) || moving;
      moving = this.camera.x !== this.target.x || this.camera.y !== this.target.y || moving;
      moving = this._render(delta, false) || moving;
      if (moving) this._requestFrame();
      else this.lastFrame = 0;
    }

    _render(delta, immediate) {
      if (!this.cards.length || !this.columns || this.mode !== 'free') return false;
      let moving = false;
      const mobile = this.width <= 768;
      const preloadX = this.spacingX / 2;
      const preloadY = this.spacingY / 2;
      const startColumn = Math.floor(this.camera.x / this.spacingX) - Math.floor(this.columns / 2);
      const startRow = Math.floor(this.camera.y / this.spacingY) - Math.floor(this.rows / 2);
      for (let row = startRow; row < startRow + this.rows; row++) {
        for (let column = startColumn; column < startColumn + this.columns; column++) {
          const card = this.cards[modulo(row, this.rows) * this.columns + modulo(column, this.columns)];
          if (!card) continue;
          const seed = hash(column, row, 157);
          // Alternating columns form a staggered brick pattern without permanent random offsets.
          const worldX = column * this.spacingX;
          const worldY = (row + (modulo(column, 2) ? 0.5 : 0)) * this.spacingY;
          const fresh = card.column !== column || card.row !== row;
          if (fresh) {
            card.column = column;
            card.row = row;
            const sizeVariation = hash(column, row, 811);
            const featuredInitial = mobile && column === 0 && row === 0;
            card.scale = featuredInitial ? 1.4 : sizeVariation > 0.75 ? 1.2 : !mobile && sizeVariation < 0.3 ? 0.8 : 1;
            card.width = this.cardWidth * card.scale;
            card.height = card.width * 1340 / 1080 + 42;
            card.button.style.width = card.width + 'px';
            card.button.style.setProperty('--card-intro-delay', Math.round(hash(column, row, 1123) * 900) + 'ms');
            // A diagonal cadence spreads the test images without an obvious repeated row.
            const imageIndex = modulo(column + row * 4 + Math.floor(row / 3), this.filteredItems.length);
            const featured = column === 0 && row === 0 && this.filteredItems.includes(this.featuredProject);
            this._setCardItem(card, featured ? this.featuredProject : this.filteredItems[imageIndex]);
          }
          const x = worldX - this.camera.x + this.width / 2 - card.width / 2;
          const y = worldY - this.camera.y + this.height / 2 - card.height / 2;
          if(mobile&&!card.visible&&(x>this.width+preloadX||x+card.width<-preloadX||y>this.height+preloadY||y+card.height<-preloadY)){
            // Far recycled cells have no visible spring to simulate. Restart them
            // in the preload margin, well before they can enter the screen.
            card.x=x;card.y=y;card.vx=card.vy=card.rotation=0;
            if(fresh){card.button.style.visibility='hidden';card.button.tabIndex=-1;}
            continue;
          }
          const previousX = card.x;
          const previousY = card.y;
          const distance = Math.hypot(worldX - this.focus.x, worldY - this.focus.y);
          const distanceFactor = clamp(distance / Math.max(this.width, this.height, this.spacingX * 1.5), 0, 1);
          const angularFrequency = 1 / (22 + distanceFactor * 90);
          const damping = 0.79;
          if (fresh || immediate || this.reducedMotion) {
            card.x = x;
            card.y = y;
            card.vx = card.vy = 0;
          } else if (mobile) {
            // Closed-form spring: the same trajectory at 30/60/120 Hz and after a
            // slow image frame, without accumulating substep error or extra momentum.
            const decay = Math.exp(-damping * angularFrequency * delta);
            const frequency = angularFrequency * Math.sqrt(1 - damping * damping);
            const sine = Math.sin(frequency * delta), cosine = Math.cos(frequency * delta);
            const b = decay * sine / frequency, a = decay * cosine + damping * angularFrequency * b;
            const c = -angularFrequency * angularFrequency * b, d = decay * cosine - damping * angularFrequency * b;
            const dx = card.x - x, dy = card.y - y;
            card.x = x + a * dx + b * card.vx;
            card.y = y + a * dy + b * card.vy;
            card.vx = c * dx + d * card.vx;
            card.vy = c * dy + d * card.vy;
          } else {
            // Substeps keep the damped spring stable on low-refresh and temporarily busy devices.
            const steps = Math.ceil(delta / 8);
            const step = delta / steps;
            for (let index = 0; index < steps; index++) {
              card.vx += ((x - card.x) * angularFrequency * angularFrequency - 2 * damping * angularFrequency * card.vx) * step;
              card.vy += ((y - card.y) * angularFrequency * angularFrequency - 2 * damping * angularFrequency * card.vy) * step;
              card.x += card.vx * step;
              card.y += card.vy * step;
            }
          }
          // Bound the trailing displacement so fast, reversing gestures keep neighboring cards apart.
          const boundedX = clamp(card.x, x - this.gapX * 0.3, x + this.gapX * 0.3);
          const boundedY = clamp(card.y, y - this.gapY * 0.3, y + this.gapY * 0.3);
          if (mobile) {
            if (boundedX !== card.x) card.vx = 0;
            if (boundedY !== card.y) card.vy = 0;
          }
          card.x = boundedX;
          card.y = boundedY;
          if (Math.abs(card.x - x) < 0.025 && Math.abs(card.vx) < 0.002) {
            card.x = x;
            card.vx = 0;
          }
          if (Math.abs(card.y - y) < 0.025 && Math.abs(card.vy) < 0.002) {
            card.y = y;
            card.vy = 0;
          }
          const speedX = fresh || immediate ? 0 : (card.x - previousX) / delta;
          const speedY = fresh || immediate ? 0 : (card.y - previousY) / delta;
          const resting = card.x === x && card.y === y && !card.vx && !card.vy && this.camera.x === this.target.x && this.camera.y === this.target.y;
          const desiredRotation = this.reducedMotion || immediate || resting ? 0 : clamp((speedX * 1.05 - speedY * (seed - 0.5) * 1.4) * (1.25 - distanceFactor * 0.4), -3.4, 3.4);
          card.rotation += (desiredRotation - card.rotation) * (immediate || this.reducedMotion ? 1 : 1 - Math.exp(-delta / (110 + seed * 55)));
          if (Math.abs(card.rotation - desiredRotation) < 0.008) card.rotation = desiredRotation;
          moving = card.x !== x || card.y !== y || Boolean(card.vx || card.vy) || card.rotation !== desiredRotation || moving;
          const visible = card.x < this.width + 24 && card.x + card.width > -24 && card.y < this.height + 24 && card.y + card.height > -24;
          // Recycled cells can sit far outside the viewport. Fetch only nearby artwork.
          if (card.requestedSource !== card.source &&
              card.x < this.width + preloadX && card.x + card.width > -preloadX &&
              card.y < this.height + preloadY && card.y + card.height > -preloadY) {
            card.image.fetchPriority = visible ? 'high' : 'low';
            this._loadCardImage(card, card.source);
          } else if (visible && !card.visible) card.image.fetchPriority = 'high';
          if (fresh || visible !== card.visible) {
            card.visible = visible;
            card.button.style.visibility = visible ? 'visible' : 'hidden';
            card.button.tabIndex = visible ? 0 : -1;
          }
          if (visible) card.button.style.transform = 'translate3d(' + card.x.toFixed(2) + 'px,' + card.y.toFixed(2) + 'px,0) rotate(' + card.rotation.toFixed(3) + 'deg)';
        }
      }
      return moving;
    }

    _onPointerDown(event) {
      if(this.mode==='list'&&this.listLayout?.mobile){this._startMobileList(event);return;}
      if (this.mode !== 'free' || this.paused || this.pointer || !event.isPrimary || event.button !== 0) return;
      if (event.target.closest('a, input, textarea, select, [data-no-drag]')) return;
      this.velocity.x = this.velocity.y = 0;
      this._setFocus(event.clientX, event.clientY);
      this.pointer = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, time: event.timeStamp, dragging: false };
      window.addEventListener('pointermove', this.handlePointerMove, { passive: false });
      window.addEventListener('pointerup', this.handlePointerUp);
      window.addEventListener('pointercancel', this.handlePointerCancel);
    }

    _onPointerMove(event) {
      const pointer = this.pointer;
      if (!pointer || event.pointerId !== pointer.id) return;
      if(pointer.kind==='list'){this._moveMobileList(event);return;}
      if (!pointer.dragging && Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) < 6) return;
      if (!pointer.dragging) {
        pointer.dragging = true;
        this.root.classList.add('is-dragging');
        this.root.setPointerCapture(event.pointerId);
        this._markInteracted();
      }
      event.preventDefault();
      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      const elapsed = clamp(event.timeStamp - pointer.time, 8, 64);
      this.target.x -= dx;
      this.target.y -= dy;
      if (!this.reducedMotion) {
        this.velocity.x = this.velocity.x * 0.5 + clamp(-dx / elapsed, -3.2, 3.2) * 0.5;
        this.velocity.y = this.velocity.y * 0.5 + clamp(-dy / elapsed, -3.2, 3.2) * 0.5;
      }
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      pointer.time = event.timeStamp;
      this._requestFrame();
    }

    _onPointerUp(event) {
      if (!this.pointer || event.pointerId !== this.pointer.id) return;
      if(this.pointer.kind==='list'){this._endMobileList(event);return;}
      const dragged = this.pointer.dragging;
      if (dragged) this.suppressClickUntil = performance.now() + 250;
      if (!dragged || event.timeStamp - this.pointer.time > 90 || this.reducedMotion) this.velocity.x = this.velocity.y = 0;
      this._cancelPointer();
      this._requestFrame();
    }

    _onPointerCancel(event) {
      if (!this.pointer || event.pointerId !== this.pointer.id) return;
      if(this.pointer.kind==='list'){this._endMobileList(event,true);return;}
      this.velocity.x = this.velocity.y = 0;
      this._cancelPointer();
      this._requestFrame();
    }

    _cancelPointer() {
      const pointer = this.pointer;
      this.pointer = null;
      this.root.classList.remove('is-dragging');
      if (pointer && this.root.hasPointerCapture(pointer.id)) this.root.releasePointerCapture(pointer.id);
      window.removeEventListener('pointermove', this.handlePointerMove);
      window.removeEventListener('pointerup', this.handlePointerUp);
      window.removeEventListener('pointercancel', this.handlePointerCancel);
    }

    _onClick(event) {
      const button = event.target.closest('.gallery-card');
      if (!button || !this.plane.contains(button) || this.paused) return;
      if (event.detail !== 0 && performance.now() < this.suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const card = this.cardRecords.get(button);
      if (!card || !card.item || card.item.locked === true) return;
      this._markInteracted();
      this.onOpen(card.item, this._cardOrigin(card));
    }

    _cardOrigin(card) {
      const { button, image, media } = card;
      return { button, image, media, rect: image.getBoundingClientRect(), radius: parseFloat(getComputedStyle(image).borderTopLeftRadius) || 0 };
    }

    _onWheel(event) {
      if(this.mode==='list'&&this.listLayout?.mobile&&!this.paused&&!event.ctrlKey&&!event.metaKey){
        event.preventDefault();if(this.pointer)return;const unit=event.deltaMode===1?16:event.deltaMode===2?this.height:1;
        this.listMotion.position=clamp(this.listMotion.position+event.deltaY*unit,0,Math.max(0,this.cards.length-1)*this.listLayout.step);this.listMotion.velocity=0;this.listMotion.phase='idle';this._markInteracted();this._requestFrame();clearTimeout(this.listWheelTimer);this.listWheelTimer=setTimeout(()=>{if(this.mode==='list'&&this.listLayout?.mobile&&!this.pointer)this._snapMobileList();},160);return;
      }
      if (this.mode !== 'free' || this.paused || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      this._setFocus(event.clientX, event.clientY);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.height : 1;
      this.target.x += event.deltaX * unit;
      this.target.y += event.deltaY * unit;
      this.velocity.x = this.velocity.y = 0;
      this._markInteracted();
      this._requestFrame();
    }

    _onKeyDown(event) {
      if(this.mode==='list'&&!this.paused&&['ArrowDown','ArrowUp','PageDown','PageUp','Home','End'].includes(event.key)){
        event.preventDefault();const last=Math.max(0,this.cards.length-1),current=Math.round(this.root.scrollTop/this.listLayout.step);
        const next=event.key==='Home'?0:event.key==='End'?last:clamp(current+(['ArrowUp','PageUp'].includes(event.key)?-1:1),0,last);
        if(this.listLayout.mobile){this.listMotion.target=next*this.listLayout.step;this.listMotion.velocity=0;this.listMotion.phase='snap';this._requestFrame();return;}
        this.root.scrollTo({top:next*this.listLayout.step,behavior:this.reducedMotion?'instant':'smooth'});return;
      }
      if (event.target !== this.root || this.mode !== 'free' || this.paused) return;
      const distance = this.cardWidth * (event.shiftKey ? 2 : 0.8);
      this.focus.x = this.camera.x;
      this.focus.y = this.camera.y;
      const offsets = { ArrowLeft: [-distance, 0], ArrowRight: [distance, 0], ArrowUp: [0, -distance], ArrowDown: [0, distance] };
      if (offsets[event.key]) {
        event.preventDefault();
        this.target.x += offsets[event.key][0];
        this.target.y += offsets[event.key][1];
      } else if (event.key === 'Home') {
        event.preventDefault();
        this.target.x = this.target.y = 0;
      } else return;
      this.velocity.x = this.velocity.y = 0;
      this._markInteracted();
      this._requestFrame();
    }

    _setFocus(clientX, clientY) {
      const rect = this.root.getBoundingClientRect();
      this.focus.x = this.target.x + clientX - rect.left - this.width / 2;
      this.focus.y = this.target.y + clientY - rect.top - this.height / 2;
    }
  }

  window.SanGallery = SanGallery;
})();
