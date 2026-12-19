/* Zoom integrado ao runtime principal para manter a publicação compatível. */
(function(){
  'use strict';
  const inputModality=document.documentElement;
  document.addEventListener('pointerdown',()=>inputModality.classList.add('has-pointer-modality'),true);
  document.addEventListener('keydown',event=>{if(event.key==='Tab'||event.key.startsWith('Arrow'))inputModality.classList.remove('has-pointer-modality');},true);
  const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
  const midpoint=touches=>({x:(touches[0].clientX+touches[1].clientX)/2,y:(touches[0].clientY+touches[1].clientY)/2});
  const distance=touches=>Math.hypot(touches[0].clientX-touches[1].clientX,touches[0].clientY-touches[1].clientY);
  const spring=(value,velocity,target,dt)=>{const frequency=.018,difference=value-target,c=velocity+frequency*difference,decay=Math.exp(-frequency*dt);return [target+(difference+c*dt)*decay,(velocity-frequency*c*dt)*decay];};
  window.SanViewerZoom=class {
    constructor({viewer,stage,ready,settled=()=>true}){
      this.viewer=viewer;this.stage=stage;this.ready=ready;this.settled=settled;this.requestToken=0;this.pending=false;this.state=null;this.candidate=null;this.frame=0;this.lastFrame=0;this.suppressClickUntil=0;this.exitLayer=null;this.exitAnimation=null;
      const button=this.button=document.createElement('button');button.type='button';button.className='viewer-zoom-button';button.id='viewerZoomButton';button.setAttribute('aria-label','Ampliar imagem');button.setAttribute('aria-pressed','false');
      button.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5M7.5 10.5h6"/><path class="zoom-plus" d="M10.5 7.5v6"/></svg>';
      viewer.querySelector('.viewer-topbar').prepend(button);
      button.addEventListener('click',()=>this.toggle());
      viewer.addEventListener('touchstart',event=>this.start(event),{passive:false});
      viewer.addEventListener('touchmove',event=>this.move(event),{passive:false});
      viewer.addEventListener('touchend',event=>this.end(event),{passive:false});
      viewer.addEventListener('touchcancel',()=>{this.candidate=null;if(this.state){this.state.gesture=null;this.settle();}},{passive:true});
      viewer.addEventListener('gesturestart',event=>{if(innerWidth<=768&&this.ready()&&(this.candidate||this.state))event.preventDefault();},{passive:false});
      viewer.addEventListener('click',event=>{if(performance.now()<this.suppressClickUntil&&!event.target.closest('button,a')){event.preventDefault();event.stopPropagation();}},{capture:true});
      this.stageLabel=stage.getAttribute('aria-label');
    }
    async toggle(){
      if(this.state){this.reset(true);return;}if(this.pending||!this.ready()||innerWidth>768)return;
      const token=++this.requestToken;this.pending=true;this.button.setAttribute('aria-busy','true');
      try{while(this.ready()&&!this.settled()&&token===this.requestToken)await new Promise(requestAnimationFrame);if(!this.ready()||token!==this.requestToken)return;let source=this.visibleImage();if(!source){const candidate=this.stage.querySelector('#viewerImage');if(candidate?.decode)await Promise.race([candidate.decode().catch(()=>{}),new Promise(resolve=>{candidate.addEventListener('load',resolve,{once:true});candidate.addEventListener('error',resolve,{once:true});})]);source=this.visibleImage();}if(!source||!this.ready()||token!==this.requestToken)return;this.activate(source);const s=this.state;if(!s)return;const scale=Math.min(2,s.maxScale),bounds=this.bounds(scale),x=(s.rect.width-s.rect.width*scale)/2,y=(s.rect.height-s.rect.height*scale)/2;s.target={scale,x:clamp(x,...bounds.x),y:clamp(y,...bounds.y)};s.phase='spring';this.schedule();}
      finally{if(token===this.requestToken){this.pending=false;this.button.removeAttribute('aria-busy');}}
    }
    get active(){return Boolean(this.state);}
    visibleImage(){
      return Array.from(this.stage.querySelectorAll('#viewerImage,.viewer-project-photo img')).filter(image=>image.complete&&image.naturalWidth).sort((a,b)=>{
        const score=image=>{const r=image.getBoundingClientRect(),visible=Math.max(0,Math.min(innerHeight-24,r.bottom)-Math.max(72,r.top))*Math.max(0,Math.min(innerWidth,r.right)-Math.max(0,r.left)),distance=Math.abs(r.top+r.height/2-(72+innerHeight-24)/2);return visible/(1+distance/innerHeight);};return score(b)-score(a);
      })[0];
    }
    activate(source,{fit=false}={}){
      if(this.state||!source?.naturalWidth)return;
      source.projectEntryMotion?.cancel();
      source.getAnimations().filter(animation=>animation.id==='project-photo-entry').forEach(animation=>animation.finish());
      this.exitAnimation?.cancel();this.exitLayer?.remove();this.exitAnimation=null;this.exitLayer=null;
      const scroll=this.stage.scrollTop,overflow=this.stage.style.overflowY;this.stage.style.overflowY='hidden';this.stage.scrollTop=scroll;
      const sourceRect=source.getBoundingClientRect(),rect={left:sourceRect.left,top:sourceRect.top,width:sourceRect.width,height:sourceRect.height};
      if(fit){const margin=24,top=72,bottom=32,ratio=source.naturalWidth/source.naturalHeight,width=Math.min(innerWidth-margin*2,(innerHeight-top-bottom)*ratio)*1.45,height=width/ratio;rect.width=width;rect.height=height;rect.left=(innerWidth-width)/2;rect.top=top+(innerHeight-top-bottom-height)/2;}
      const layer=document.createElement('div'),image=source.cloneNode(false);layer.className='viewer-zoom-layer';layer.setAttribute('aria-hidden','true');image.removeAttribute('id');image.className='viewer-zoom-image';image.draggable=false;image.loading='eager';image.removeAttribute('srcset');image.removeAttribute('sizes');image.src=source.currentSrc||source.src;
      // A cópia ampliada não herda os limites de largura da lista de fotos.
      image.removeAttribute('style');
      Object.assign(image.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px',borderRadius:getComputedStyle(source).borderRadius,transform:'none',filter:'none',clipPath:'none',opacity:1});layer.append(image);this.viewer.append(layer);
      this.state={rect,sourceRect,layer,image,maxScale:clamp(Math.min(source.naturalWidth/rect.width,source.naturalHeight/rect.height),1,5),current:{scale:1,x:0,y:0},velocity:{scale:0,x:0,y:0},gesture:null,phase:'idle',target:null,overflow,scroll};
      if(fit&&!matchMedia('(prefers-reduced-motion:reduce)').matches&&(Math.abs(rect.left-sourceRect.left)>1||Math.abs(rect.top-sourceRect.top)>1||Math.abs(rect.width-sourceRect.width)>1)){
        const motion=image.animate([{left:sourceRect.left+'px',top:sourceRect.top+'px',width:sourceRect.width+'px',height:sourceRect.height+'px'},{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'}],{duration:420,easing:'cubic-bezier(.22,.85,.25,1)',fill:'both'});
        this.state.expanding=motion;motion.finished.then(()=>{if(this.state?.image===image){motion.cancel();Object.assign(image.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'});this.state.expanding=null;}},()=>{});
      }
      this.viewer.classList.add('is-image-zoomed');this.stage.setAttribute('aria-label','Imagem ampliada. Use dois dedos para ajustar o zoom e arraste para explorar.');this.button.setAttribute('aria-label','Redefinir zoom');this.button.setAttribute('aria-pressed','true');
    }
    openImage(source){if(this.state){this.reset(true);return;}if(innerWidth>768||!this.ready()||!this.settled()||!source?.naturalWidth)return;this.activate(source,{fit:true});}
    interruptExpansion(){
      const s=this.state;if(!s?.expanding)return;
      const r=s.image.getBoundingClientRect();s.expanding.cancel();s.expanding=null;
      s.current={scale:r.width/s.rect.width,x:r.left-s.rect.left,y:r.top-s.rect.top};s.paintedScale=null;
      Object.assign(s.image.style,{left:s.rect.left+'px',top:s.rect.top+'px',width:r.width+'px',height:r.height+'px',transform:`translate3d(${s.current.x}px,${s.current.y}px,0)`});
    }
    pair(touches,gesture){
      const all=Array.from(touches);if(gesture?.ids?.every(id=>id!==undefined)&&new Set(gesture.ids).size===2){const pair=gesture.ids.map(id=>all.find(t=>t.identifier===id));if(pair.every(Boolean))return pair;}return all.slice(0,2);
    }
    rebase(touches,time){
      const s=this.state;s.phase='idle';s.target=null;s.velocity={scale:0,x:0,y:0};
      if(touches.length>=2){const pair=this.pair(touches,s.gesture);s.gesture={type:'pinch',ids:pair.map(t=>t.identifier),center:midpoint(pair),distance:Math.max(1,distance(pair)),time};}
      else if(touches.length===1){const t=touches[0];s.gesture={type:'pan',id:t.identifier,x:t.clientX,y:t.clientY,time};}
      else s.gesture=null;
    }
    start(event){
      if(innerWidth>768||!this.ready()||!this.settled()||event.target.closest('button,a'))return;
      const source=()=>event.target.closest('#viewerImage,.viewer-project-photo img')||event.target.closest('.viewer-project-photo')?.querySelector('img')||this.visibleImage();
      if(!this.state&&event.touches.length===1)this.candidate=source();
      if(!this.state&&event.touches.length>=2)this.activate(source()||this.candidate);
      if(!this.state)return;if(event.cancelable)event.preventDefault();this.interruptExpansion();this.rebase(event.touches,event.timeStamp);
    }
    move(event){
      const s=this.state,g=s?.gesture;if(!s||!g)return;if(event.cancelable)event.preventDefault();const p=s.current;
      if(event.touches.length>=2){
        if(g.type!=='pinch'){this.rebase(event.touches,event.timeStamp);return;}
        const pair=this.pair(event.touches,g),center=midpoint(pair),nextDistance=Math.max(1,distance(pair));
        const anchorX=(g.center.x-s.rect.left-p.x)/p.scale,anchorY=(g.center.y-s.rect.top-p.y)/p.scale,raw=p.scale*nextDistance/g.distance;
        p.scale=raw<1?1-(1-raw)*.25:raw>s.maxScale?s.maxScale+(raw-s.maxScale)*.15:raw;
        p.x=center.x-s.rect.left-anchorX*p.scale;p.y=center.y-s.rect.top-anchorY*p.scale;
        g.center=center;g.distance=nextDistance;g.time=event.timeStamp;
      }else if(event.touches.length===1){
        if(g.type!=='pan'){this.rebase(event.touches,event.timeStamp);return;}
        const t=Array.from(event.touches).find(t=>t.identifier===g.id)||event.touches[0],dt=clamp(event.timeStamp-g.time,1,80),x=p.x,y=p.y;
        p.x+=t.clientX-g.x;p.y+=t.clientY-g.y;this.constrain(true);
        const factor=1-Math.exp(-dt/35);s.velocity.x+=(clamp((p.x-x)/dt,-3,3)-s.velocity.x)*factor;s.velocity.y+=(clamp((p.y-y)/dt,-3,3)-s.velocity.y)*factor;
        g.x=t.clientX;g.y=t.clientY;g.time=event.timeStamp;
      }
      if(g.type==='pinch')this.constrain(true);this.suppressClickUntil=performance.now()+350;this.schedule();
    }
    end(event){
      if(!this.state){if(!event.touches.length)this.candidate=null;return;}
      if(event.target.closest('button,a'))return;if(event.cancelable)event.preventDefault();
      if(event.touches.length){this.rebase(event.touches,event.timeStamp);return;}
      const s=this.state,g=s.gesture;if(!g||g.type!=='pan'||event.timeStamp-g.time>80)s.velocity.x=s.velocity.y=0;
      s.gesture=null;this.suppressClickUntil=performance.now()+350;this.settle();
    }
    bounds(scale){
      const r=this.state.rect;
      const axis=(start,size,min,max)=>{const length=size*scale;if(length<=max-min){const center=clamp(start+size/2,min+length/2,max-length/2),target=center-start-length/2;return [target,target];}return [max-start-length,min-start];};
      return {x:axis(r.left,r.width,16,innerWidth-16),y:axis(r.top,r.height,72,innerHeight-24)};
    }
    constrain(soft=false){
      const p=this.state.current,b=this.bounds(p.scale);
      for(const key of ['x','y']){if(soft&&this.state.gesture?.type==='pinch'&&b[key][0]===b[key][1])continue;const value=clamp(p[key],...b[key]);if(value!==p[key])p[key]=soft?value+120*Math.tanh((p[key]-value)/120)*.3:value;}
    }
    settle(){
      const s=this.state;if(!s)return;
      if(s.current.scale<=1.025){this.reset(true);return;}
      if(s.current.scale>s.maxScale){const b=this.bounds(s.maxScale);s.target={scale:s.maxScale,x:clamp(s.current.x,...b.x),y:clamp(s.current.y,...b.y)};s.phase='spring';}
      else{s.phase='inertia';s.target=null;}this.schedule();
    }
    schedule(){if(!this.frame&&this.state)this.frame=requestAnimationFrame(time=>this.tick(time));}
    tick(time){
      this.frame=0;const s=this.state;if(!s)return;const dt=this.lastFrame?clamp(time-this.lastFrame,1,100):16.667;this.lastFrame=time;const p=s.current,v=s.velocity;
      if(!s.gesture&&s.phase==='spring'){
        if(matchMedia('(prefers-reduced-motion:reduce)').matches){Object.assign(p,s.target);s.phase='idle';}
        else{let moving=false;for(const key of ['scale','x','y']){[p[key],v[key]]=spring(p[key],v[key],s.target[key],dt);if(Math.abs(p[key]-s.target[key])>(key==='scale'?.0001:.08)||Math.abs(v[key])>(key==='scale'?.00001:.002))moving=true;}if(!moving){Object.assign(p,s.target);s.phase='idle';v.x=v.y=v.scale=0;}}
      }else if(!s.gesture&&s.phase==='inertia'){
        const b=this.bounds(p.scale);let moving=false;
        for(const key of ['x','y']){const target=clamp(p[key],...b[key]);if(Math.abs(target-p[key])>.05)[p[key],v[key]]=spring(p[key],v[key],target,dt);else{const decay=Math.exp(-dt/190);p[key]+=v[key]*190*(1-decay);v[key]*=decay;}
          if(Math.abs(v[key])>.005||Math.abs(p[key]-clamp(p[key],...b[key]))>.1)moving=true;
        }
        if(!moving){this.constrain();v.x=v.y=0;s.phase='idle';}
      }
      const scale=Number(p.scale.toFixed(5));if(s.paintedScale!==scale){s.image.style.width=(s.rect.width*scale)+'px';s.image.style.height=(s.rect.height*scale)+'px';s.paintedScale=scale;}s.image.style.transform=`translate3d(${p.x.toFixed(3)}px,${p.y.toFixed(3)}px,0)`;
      if(!s.gesture&&s.phase!=='idle')this.schedule();else this.lastFrame=0;
    }
    reset(animate=false){
      this.interruptExpansion();
      this.requestToken++;this.pending=false;this.button.removeAttribute('aria-busy');const s=this.state;if(!s)return;cancelAnimationFrame(this.frame);this.frame=0;this.lastFrame=0;this.state=null;this.candidate=null;this.stage.style.overflowY=s.overflow;this.stage.scrollTop=s.scroll;this.viewer.classList.remove('is-image-zoomed');this.stage.setAttribute('aria-label',this.stageLabel);this.button.setAttribute('aria-label','Ampliar imagem');this.button.setAttribute('aria-pressed','false');this.suppressClickUntil=performance.now()+350;
      s.expanding?.cancel();
      if(animate&&!matchMedia('(prefers-reduced-motion:reduce)').matches){
        s.layer.style.pointerEvents='none';this.exitLayer=s.layer;const motion=this.exitAnimation=s.layer.animate([{opacity:1},{opacity:0}],{duration:320,easing:'cubic-bezier(.22,1,.36,1)'}),cleanup=()=>{s.layer.remove();if(this.exitLayer===s.layer){this.exitLayer=null;this.exitAnimation=null;}};motion.finished.then(cleanup,cleanup);s.image.animate([{left:s.image.style.left,top:s.image.style.top,width:s.image.style.width,height:s.image.style.height,transform:s.image.style.transform},{left:s.sourceRect.left+'px',top:s.sourceRect.top+'px',width:s.sourceRect.width+'px',height:s.sourceRect.height+'px',transform:'none'}],{duration:320,easing:'cubic-bezier(.22,1,.36,1)'});
      }else s.layer.remove();
    }
  };
})();

/* SAN — navegação, painéis e visualização das imagens. */
(() => {
  'use strict';

  const initialize = () => {
    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
    const body = document.body;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    const header = $('#siteHeader');
    const footer = $('#siteFooter');
    const galleryRoot = $('#galleryViewport');
    const tools = $$('.gallery-tools');
    const filterDisclosure = $('#filterDisclosure');
    const filterToggle = $('#filterToggle');
    const filterOptions = $('#filterOptions');
    const mobileNav = $('#mobileNav');
    const burger = $('#burgerBtn');
    const exploreMenuBackdrop = $('#exploreMenuBackdrop');
    const exploreMenuContent = $('#exploreMenuContent');
    const aboutPanel = $('#aboutPanel');
    const contactPanel = $('#contactPanel');
    const panels = [aboutPanel, contactPanel].filter(Boolean);
    const navLinks = $$('[data-view]');
    const projects = Array.isArray(window.SAN_PROJECTS) ? window.SAN_PROJECTS : [];
    const site = window.SAN_CONTENT?.site;
    const siteSettings = window.SanSiteSettings;
    const settings = site || siteSettings?.defaults || {};
    const menuSettings=siteSettings.normalizeMenuSettings(settings.menu,settings.fontLibrary||[]);
    const menuType=menuSettings.typography;
    const categoryIds=new Set(['all',...(window.SAN_CONTENT?.categories||siteSettings.normalizeCategories()).map(item=>item.id)]);
    const familyFor = (key, fallback) => siteSettings?.fontFamily?.(settings[key], settings.fontLibrary) || fallback;
    const bodyFamily = familyFor('bodyFont', 'Inter');
    const introMode = new URLSearchParams(location.search).get('intro') === 'swarm' ? 'swarm' : settings.intro;
    const panelClosures = new Map();
    const state = { view: null, category: 'all', mode: 'free', menuOpen: false, filtersOpen: false, interacted: false };
    const exploreMenuMotion={active:false,animation:null,contentAnimation:null,nameAnimation:null,timer:0,openDelay:0,formHome:null,revealObserver:null,scrollFrame:0,layoutWidth:0,layoutHeight:0};
    const filterMotion={panel:null,content:null,button:null,skin:null,frame:0,link:0,timer:0};
    let approvedFilter=null;
    const emailLetters=[];
    const emailFontContext=document.createElement('canvas').getContext('2d');
    const roleWords=[],roleFontContext=document.createElement('canvas').getContext('2d');
    let gallery = null;
    let resizeFrame = 0;
    let panelFocusFrame = 0;
    const intro = { complete: false, token: 0, firstFrame: 0, secondFrame: 0, decodeTimer: 0, hintTimer: 0, chromeTimer: 0, finishDecodeWait: null, finishHintWait: null };
    const swarmPreview = introMode === 'swarm';
    let visitedProjects = false;
    let stopSwarm = null;

    const root = document.documentElement;
    const isColor = (color) => /^#[a-f\d]{6}$/i.test(color);
    const luminance = (color) => {
      const [red, green, blue] = color.slice(1).match(/../g).map((pair) => {
        const channel = parseInt(pair, 16) / 255;
        return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
      });
      return .2126 * red + .7152 * green + .0722 * blue;
    };
    if (site) {
      const colors = {
        '--bg':site.backgroundColor,
        '--body-color': site.bodyColor,
        '--chrome-color': site.chromeColor?.toLowerCase() === '#ffffff' ? null : site.chromeColor,
        '--contact-color': site.contactColor,
        '--marquee-color': site.marqueeColor,
        '--accent': site.accent,
      };
      for (const [property, value] of Object.entries(colors)) {
        if (isColor(value)) root.style.setProperty(property, value);
      }
      if(isColor(site.backgroundColor)){
        root.style.setProperty('--bg-rgb',site.backgroundColor.slice(1).match(/../g).map(pair=>parseInt(pair,16)).join(' '));
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content',site.backgroundColor);
      }
      if (isColor(site.accent)) root.style.setProperty('--accent-ink', luminance(site.accent) > .179 ? '#000' : '#fff');
      const fonts = {
        '--body-font': bodyFamily,
        '--chrome-font': familyFor('chromeFont', 'Humane'),
        '--contact-font': familyFor('contactFont', 'Humane'),
        '--marquee-font': familyFor('marqueeFont', 'Inter'),
      };
      for (const [property, family] of Object.entries(fonts)) {
        root.style.setProperty(property, CSS.escape(family));
      }
      root.style.setProperty('--chrome-weight',fonts['--chrome-font']==='Humane'?'700':'400');
      root.style.setProperty('--contact-weight',fonts['--contact-font']==='Humane'?'700':'400');
      root.style.setProperty('--contact-tracking',fonts['--contact-font']==='Humane'?'.01em':'-.025em');
      for (const part of ['chrome','body','contact','marquee']) {
        const scale=site[part+'Scale'];
        root.style.setProperty('--'+part+'-scale', String(Number.isFinite(scale)&&scale>=50&&scale<=180?scale/100:1));
      }
      window.sanResponsiveTypography?.destroy();
      siteSettings.applyDesktopLab(site.lab);
      root.classList.toggle('no-header-blur', site.headerBlur === false);
      root.classList.toggle('no-header-fade', site.headerFade === false);
      root.classList.toggle('no-footer-blur', site.footerBlur === false);
      root.classList.toggle('no-footer-fade', site.footerFade === false);
    }
    for(const [role,choice] of Object.entries(menuType)){
      const family=siteSettings.menuFontFamily(choice.font,settings.fontLibrary||[])||siteSettings.menuRoleDefaults[role].font;
      for(const [key,value] of Object.entries({font:CSS.escape(family),scale:choice.scale/100,line:choice.lineHeight/100,letter:choice.letterSpacing+'em',weight:choice.weight,emphasis:choice.emphasisWeight}))root.style.setProperty(`--menu-${role}-${key}`,String(value));
    }
    root.style.setProperty('--body-font',root.style.getPropertyValue('--menu-body-font'));
    root.style.setProperty('--body-scale',String(menuType.body.scale/100));
    root.style.setProperty('--chrome-scale',String(menuType.chrome.scale/100));
    const menuColors={'about-bg':menuSettings.aboutBackground||settings.accent,'contact-bg':menuSettings.contactBackground,'about-text':menuSettings.aboutText,'contact-text':menuSettings.contactText,'contact-heading':menuSettings.contactHeading||settings.accent,'credit-color':menuSettings.creditColor};
    for(const [key,value] of Object.entries(menuColors))root.style.setProperty('--menu-'+key,value);
    root.style.setProperty('--menu-contact-rgb',menuSettings.contactBackground.slice(1).match(/../g).map(pair=>parseInt(pair,16)).join(' '));
    for(const key of ['menuDuration','revealDuration','themeDuration','nameDuration','emailDuration'])root.style.setProperty({'menuDuration':'--menu-duration','revealDuration':'--menu-reveal-duration','themeDuration':'--menu-theme-duration','nameDuration':'--name-split-duration','emailDuration':'--email-weight-duration'}[key],menuSettings[key]+'ms');
    root.style.setProperty('--menu-credit-scale',String(menuSettings.creditScale/100));
    root.style.setProperty('--menu-credit-line',String(menuSettings.creditLineHeight/100));
    for(const device of ['Desktop','Mobile'])root.style.setProperty('--menu-label-gap-'+device.toLowerCase(),String(menuSettings['labelGap'+device]/100));
    $('.explore-about-heading>.explore-section-label').textContent=menuSettings.nameLabel;
    $('.explore-about-heading>.explore-section-label').hidden=!menuSettings.nameLabel;
    $('.explore-contact>.explore-section-label').textContent=menuSettings.contactLabel;
    $('.explore-contact>.explore-section-label').hidden=!menuSettings.contactLabel;
    for(const [key,value]of Object.entries(menuSettings.textColors||{}))if(value)root.style.setProperty('--menu-text-'+key,value);else root.style.removeProperty('--menu-text-'+key);
    const professionMap=siteSettings.textFormatting.plainTextMap(menuSettings.professions),professionLines=professionMap.plain.split('\n').filter(Boolean),professionUnderlines=siteSettings.textFormatting.renderedRanges(menuSettings.professions,menuSettings.professionsUnderlineRanges,true),professionBold=[...menuSettings.professions.matchAll(/\*\*([\s\S]+?)\*\*/g)].map(match=>({start:professionMap.offsets.filter(offset=>offset<match.index+2).length,end:professionMap.offsets.filter(offset=>offset<match.index+match[0].length-2).length}));let professionLineOffset=0;
    $('#exploreNameRoles').replaceChildren(...professionLines.map(text=>{
      const line=document.createElement('span');line.className='explore-role-line';const base=professionLineOffset;professionLineOffset+=text.length+1;if(menuSettings.professionsAlign!=='default'){line.style.textAlign=menuSettings.professionsAlign.startsWith('justify-')?'justify':menuSettings.professionsAlign;line.style.textAlignLast=menuSettings.professionsAlign.startsWith('justify-')?menuSettings.professionsAlign.slice(8):'auto';}
      for(const token of text.matchAll(/\s+|\S+/g)){const part=token[0],start=base+token.index,end=start+part.length;
        if(!part)continue;if(/^\s+$/.test(part)){line.append(document.createTextNode(part));continue;}
        const element=document.createElement('span'),glyph=document.createElement('span');element.className='explore-role-word';glyph.className='explore-role-glyph';glyph.textContent=part;element.append(glyph);line.append(element);
        const cuts=[...new Set([start,end,...[...professionBold,...professionUnderlines].flatMap(range=>[Math.max(start,Math.min(end,range.start)),Math.max(start,Math.min(end,range.end))])])].sort((a,b)=>a-b),segments=[];glyph.replaceChildren();for(let i=0;i<cuts.length-1;i++){const a=cuts[i],b=cuts[i+1];if(b<=a)continue;const bold=professionBold.some(range=>range.start<=a&&range.end>=b),underlined=professionUnderlines.some(range=>range.start<=a&&range.end>=b),span=document.createElement('span'),value=part.slice(a-start,b-start);span.textContent=value;if(bold)span.style.fontWeight='700';if(underlined)span.style.textDecoration='underline';glyph.append(span);segments.push({text:value,bold});}
        const word={element,glyph,text:part,segments,weight:menuType.roles.weight,baseWidth:0,resetTimer:0};roleWords.push(word);
        element.addEventListener('pointerenter',event=>{
          if(event.pointerType==='touch'||!finePointer.matches||reducedMotion.matches)return;
          clearTimeout(word.resetTimer);const weights=siteSettings.menuFontWeights(menuType.roles.font).filter(weight=>weight!==word.weight);if(weights.length)setRoleWordWeight(word,weights[Math.floor(Math.random()*weights.length)],false);
        });
        const reset=()=>{clearTimeout(word.resetTimer);word.resetTimer=setTimeout(()=>setRoleWordWeight(word,menuType.roles.weight,true),menuSettings.emailDelay);};
        element.addEventListener('pointerleave',reset);element.addEventListener('pointercancel',reset);
      }
      return line;
    }));
    const displayEmail=$('.explore-email');displayEmail.href='mailto:'+menuSettings.emailAddress;displayEmail.firstElementChild.textContent=menuSettings.emailAddress;
    const form=$('#contactForm');
    form.action='https://formsubmit.co/'+encodeURIComponent('98c0122a3bd5bf45ba979f8f0fbf2861');form.dataset.endpoint='https://formsubmit.co/ajax/'+encodeURIComponent('98c0122a3bd5bf45ba979f8f0fbf2861');
    const credit=$('.explore-type-credit');credit.replaceChildren();
    for(const text of menuSettings.creditFonts.split('\n').filter(Boolean)){const line=document.createElement('span');line.textContent=text;credit.append(line);}
    if(menuSettings.creditAuthor){const author=document.createElement(menuSettings.creditUrl?'a':'span');author.textContent=menuSettings.creditAuthor;if(menuSettings.creditUrl){author.href=menuSettings.creditUrl;author.target='_blank';author.rel='noopener noreferrer';}credit.append(author);}
    credit.hidden=!credit.children.length;
    if (introMode === 'none') body.classList.add('has-instant-intro');
    const contactTitle = $('#contactTitle');
    if (contactTitle && typeof site?.contactTitle === 'string') {
      const text=site.contactTitle, bold=/\*\*([\s\S]+?)\*\*/g;
      const fragments=[];let offset=0,match;
      while((match=bold.exec(text))){
        fragments.push(document.createTextNode(text.slice(offset,match.index)));
        const strong=document.createElement('strong');strong.textContent=match[1];fragments.push(strong);offset=bold.lastIndex;
      }
      fragments.push(document.createTextNode(text.slice(offset)));contactTitle.replaceChildren(...fragments);
      const align=site.contactAlign||'center';
      contactTitle.style.textAlign=align.startsWith('justify-')?'justify':align;
      contactTitle.style.textAlignLast=align.startsWith('justify-')?align.slice(8):'auto';
    }
    const footerSignature = $('#footerSignature');
    if (footerSignature && typeof site?.footerSignature === 'string') footerSignature.textContent = site.footerSignature;
    $$('[data-social-link]').forEach((link) => {
      const url = site?.[link.dataset.socialLink];
      if (typeof url !== 'string') return;
      if (/^https?:\/\//i.test(url)) {
        link.href = url;
        link.removeAttribute('data-placeholder');
      } else {
        link.hidden = true;
      }
    });

    const viewer = $('#imageViewer');
    const viewerStage = $('#viewerStage');
    const viewerProject = $('#viewerProject');
    const viewerProjectImages = $('#viewerProjectImages');
    const viewerImage = $('#viewerImage');
    const viewerInfo = $('#viewerInfo');
    const viewerDescription = $('#viewerDescription');
    const viewerDescriptionDisclosure = $('#viewerDescriptionDisclosure');
    const viewerDescriptionToggle = $('#viewerDescriptionToggle');
    const viewerDescriptionPanel = $('#viewerDescriptionPanel');
    const viewerBottom = $('.viewer-bottom', viewer);
    const viewerClose = $('#viewerClose');
    const viewerTitle = $('#viewerTitle');
    const viewerCategory = $('#viewerCategory');
    // Photos, edge fades and metadata have independent, stable stacking layers.
    const viewerEdges=document.createElement('div');viewerEdges.className='viewer-edge-fades';viewerEdges.setAttribute('aria-hidden','true');viewerEdges.innerHTML='<div class="viewer-edge-fade viewer-edge-top"></div><div class="viewer-edge-fade viewer-edge-bottom"></div>';viewer.append(viewerEdges);viewer.classList.add('has-viewer-edge-layers');
    const descriptionMotion={timer:0,animation:null,resolve:null,promise:Promise.resolve(true),source:null,closingViewer:false};
    const imageForViewport = window.SanResponsiveImage.select;
    const viewerTiming = { open: 500, mobileOpen: 650, detailsOut: 160, close: 400 };
    const viewerMotion = 'cubic-bezier(.3,0,.2,1)';
    const mobileViewerOpenMotion = 'cubic-bezier(.35,.05,.25,1)';
    viewer.style.setProperty('--viewer-details-out-duration', `${viewerTiming.detailsOut}ms`);
    viewer.style.setProperty('--viewer-return-duration', `${viewerTiming.close}ms`);
    // Keep the description attached to its fixed toggle while the album scrolls.
    if (viewerDescriptionDisclosure && viewerDescriptionPanel) {
      viewerDescriptionDisclosure.append(viewerDescriptionPanel);
      viewerDescriptionPanel.hidden = true;
    }
    const lightbox = {
      open: false,
      closing: false,
      descriptionOpen: false,
      item: null,
      layoutWidth: 0,
      layoutPixelRatio: 1,
      token: 0,
      animation: null,
      returnFocus: null,
      sourceImage: null,
      sourceVisibility: '',
      origin: null,
      historyClosing: false,
      mobile: window.SanResponsiveImage.isMobile(),
    };
    const viewerZoom=new window.SanViewerZoom({viewer,stage:viewerStage,ready:()=>lightbox.open&&!lightbox.closing&&!lightbox.descriptionOpen&&!viewerNavigation.busy,settled:()=>!lightbox.animation});
    let viewerMetadataMotion=null;
    let stackCaption=null,stackCaptionMotions=[];

    // Project navigation stays inside the current viewer/history entry.
    const viewerNavigation={busy:false,token:0,gesture:null,animations:[],ghost:null,hintTimer:0,hintShown:false,suppressClickUntil:0,preloads:new Map()};
    const viewerNavigationControls=document.createElement('div');
    viewerNavigationControls.className='viewer-project-navigation';
    viewerNavigationControls.setAttribute('role','group');
    viewerNavigationControls.setAttribute('aria-label','Navegar entre projetos');
    const projectNavigationButton=(direction,label)=>{const button=document.createElement('button');button.type='button';button.className='viewer-project-arrow';button.setAttribute('aria-label',label);button.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${direction<0?'m14 5-7 7 7 7':'m10 5 7 7-7 7'}"/></svg>`;button.addEventListener('click',()=>navigateViewerProject(direction));return button;};
    const previousProjectButton=projectNavigationButton(-1,'Projeto anterior'),nextProjectButton=projectNavigationButton(1,'Próximo projeto');
    previousProjectButton.id='viewerPreviousProject';nextProjectButton.id='viewerNextProject';
    viewerNavigationControls.append(previousProjectButton,nextProjectButton);viewer.append(viewerNavigationControls);
    const viewerNavigationStatus=document.createElement('p');viewerNavigationStatus.className='sr-only';viewerNavigationStatus.setAttribute('role','status');viewerNavigationStatus.setAttribute('aria-live','polite');viewer.append(viewerNavigationStatus);
    const viewerSwipeHint=document.createElement('div');viewerSwipeHint.className='viewer-swipe-hint';viewerSwipeHint.setAttribute('aria-hidden','true');viewerSwipeHint.innerHTML='<svg viewBox="0 0 88 28" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path class="swipe-arrow swipe-arrow-left" d="m38 7-7 7 7 7"/><path class="swipe-arrow swipe-arrow-right" d="m50 7 7 7-7 7"/></svg>';viewerSwipeHint.insertAdjacentHTML("beforeend",'<div class="viewer-swipe-copy"><span>Passe para</span><span>os lados para</span><span>alternar de</span><span>projeto</span></div>');viewer.append(viewerSwipeHint);
    const swipeHintKey='san-viewer-swipe-hint-v2';
    try{viewerNavigation.hintShown=localStorage.getItem(swipeHintKey)==='seen';}catch{}
    function viewerProjectSequence(){return(gallery?.filteredItems||projects).filter(item=>item.src&&!item.hidden&&!item.locked);}
    function viewerProjectNavigationAllowed(){return lightbox.open&&!lightbox.closing&&!viewer.classList.contains('is-viewer-dismiss-requested')&&!lightbox.descriptionOpen&&!viewer.classList.contains('is-description-active')&&!lightbox.animation&&!viewerNavigation.busy&&!viewerZoom.active&&!viewerZoom.pending&&viewerProjectSequence().length>1;}
    function hideViewerSwipeHint(){clearTimeout(viewerNavigation.hintTimer);viewerNavigation.hintTimer=0;viewerSwipeHint.classList.remove('is-visible');}
    function syncViewerNavigation(){
      const available=lightbox.open&&!lightbox.closing&&!lightbox.descriptionOpen&&viewerProjectSequence().length>1;
      const revealNavigation=available&&viewerNavigationControls.hidden;viewerNavigationControls.hidden=!available;if(revealNavigation&&!reducedMotion.matches)viewerNavigationControls.animate([{opacity:0},{opacity:1}],{duration:200,easing:'ease-out'});
      for(const button of [previousProjectButton,nextProjectButton])button.disabled=!viewerProjectNavigationAllowed();
      viewerDescriptionToggle.disabled=viewerNavigation.busy;viewerZoom.button.disabled=viewerNavigation.busy;
      if(!available)hideViewerSwipeHint();
    }
    function showViewerSwipeHint(){
      if(!isMobileViewer()||viewerNavigation.hintShown||!viewerProjectNavigationAllowed())return;
      viewerNavigation.hintShown=true;try{localStorage.setItem(swipeHintKey,'seen');}catch{}
      viewerSwipeHint.classList.add('is-visible');viewerNavigation.hintTimer=setTimeout(hideViewerSwipeHint,6200);
    }
    function clearViewerNavigationAnimations(){viewerNavigation.animations.forEach(animation=>animation.cancel());viewerNavigation.animations=[];viewerNavigation.ghost?.remove();viewerNavigation.ghost=null;viewer.classList.remove('has-navigation-project-images');}
    function cancelViewerNavigation(){
      ++viewerNavigation.token;viewerNavigation.gesture=null;viewerNavigation.busy=false;clearViewerNavigationAnimations();hideViewerSwipeHint();viewerStage.style.removeProperty('translate');viewer.removeAttribute('aria-busy');viewer.classList.remove('is-project-switching');
      viewerDescriptionToggle.disabled=false;viewerZoom.button.disabled=false;
    }
    function returnViewerSwipe(){
      const x=parseFloat(getComputedStyle(viewerStage).translate)||0;viewerStage.style.removeProperty('translate');
      if(reducedMotion.matches||Math.abs(x)<.1)return;
      const animation=viewerStage.animate([{translate:`${x}px 0`},{translate:'0px 0px'}],{duration:260,easing:'cubic-bezier(.22,1,.36,1)',fill:'both'});viewerNavigation.animations.push(animation);
      return animation.finished.catch(()=>{}).then(()=>{animation.cancel();viewerNavigation.animations=viewerNavigation.animations.filter(item=>item!==animation);});
    }
    function preloadViewerProject(item){
      const src=new URL(imageForViewport(item).src,document.baseURI).href,cached=viewerNavigation.preloads.get(src);
      if(cached)return cached.promise;
      const image=new Image();image.decoding='async';image.fetchPriority='low';
      const entry={image,promise:null,dispose:null};let finish;
      entry.promise=new Promise(resolve=>{let timer=0,finished=false,decoding=false;finish=ok=>{if(finished)return;finished=true;clearTimeout(timer);image.onload=image.onerror=null;if(!ok&&viewerNavigation.preloads.get(src)===entry)viewerNavigation.preloads.delete(src);resolve(ok);};image.onload=()=>{if(decoding||finished)return;decoding=true;if(image.decode)image.decode().then(()=>finish(true),()=>finish(Boolean(image.complete&&image.naturalWidth)));else finish(true);};image.onerror=()=>finish(false);timer=setTimeout(()=>finish(false),15000);});
      entry.dispose=()=>{finish(false);image.removeAttribute('src');};viewerNavigation.preloads.set(src,entry);image.src=src;
      if(image.complete&&image.naturalWidth)image.onload();
      return entry.promise;
    }
    function clearViewerProjectPreloads(){for(const entry of [...viewerNavigation.preloads.values()])entry.dispose();viewerNavigation.preloads.clear();}
    function warmViewerProjects(){
      if(!lightbox.open||lightbox.closing||!lightbox.item)return;
      const sequence=viewerProjectSequence(),index=sequence.findIndex(item=>String(item.id)===String(lightbox.item.id));
      const nearby=index<0?[lightbox.item]:[sequence[index],sequence[(index+1)%sequence.length],sequence[(index+sequence.length-1)%sequence.length]],keep=new Set(nearby.map(item=>new URL(imageForViewport(item).src,document.baseURI).href));
      for(const [src,entry]of [...viewerNavigation.preloads])if(!keep.has(src)){entry.dispose();viewerNavigation.preloads.delete(src);}
      nearby.forEach(item=>preloadViewerProject(item));
    }
    async function navigateViewerProject(direction){
      if(!viewerProjectNavigationAllowed())return false;
      const sequence=viewerProjectSequence(),index=sequence.findIndex(item=>String(item.id)===String(lightbox.item?.id));
      if(index<0)return false;
      const item=sequence[(index+direction+sequence.length)%sequence.length],token=++viewerNavigation.token,dragX=parseFloat(getComputedStyle(viewerStage).translate)||0,focused=document.activeElement;
      clearViewerNavigationAnimations();viewerStage.style.translate=`${dragX}px 0px`;viewerNavigation.gesture=null;viewerNavigation.busy=true;hideViewerSwipeHint();viewer.setAttribute('aria-busy','true');syncViewerNavigation();
      try{
        const loaded=await preloadViewerProject(item);
        if(token!==viewerNavigation.token||!lightbox.open||lightbox.closing)return false;
        if(!loaded){viewerNavigationStatus.textContent='Não foi possível carregar o próximo projeto. Tente novamente.';await returnViewerSwipe();return false;}
        viewer.classList.toggle('has-navigation-project-images',viewer.classList.contains('has-project-images'));
        const ghost=viewerStage.cloneNode(true);ghost.removeAttribute('id');ghost.querySelectorAll('[id]').forEach(node=>node.removeAttribute('id'));ghost.classList.add('viewer-navigation-ghost');ghost.setAttribute('aria-hidden','true');ghost.inert=true;viewer.append(ghost);ghost.scrollTop=viewerStage.scrollTop;viewerNavigation.ghost=ghost;
        ++lightbox.token;cancelImageAnimation();restoreSource();restoreStackCaption();
        lightbox.origin=getCard(item);setViewerImage(item);concealSource(lightbox.origin);Object.assign(viewerImage.style,frameStyles(fittedRect()));viewerStage.style.removeProperty('translate');
        revealNavigatedProjectPhotos(lightbox.token);
        if(history.state?.sanProject)history.replaceState({...history.state,sanProject:String(item.id)},'',location.href);
        viewerNavigationStatus.textContent=`${item.title||'Projeto'} — ${sequence.indexOf(item)+1} de ${sequence.length}`;hapticFeedback();
        if(!reducedMotion.matches){
          const distance=document.documentElement.clientWidth,duration=380,timing={duration,easing:'cubic-bezier(.22,.85,.25,1)',fill:'both'};
          const outgoing=ghost.animate([{translate:`${dragX}px 0px`,opacity:1},{translate:`${-direction*distance}px 0px`,opacity:.35}],timing),incoming=viewerStage.animate([{translate:`${direction*distance+dragX}px 0px`,opacity:.4},{translate:'0px 0px',opacity:1}],timing);viewerNavigation.animations.push(outgoing,incoming);
          if(!viewerStage.contains(viewerInfo)){const title=viewerInfo.animate([{opacity:0,translate:`${direction*14}px 0px`},{opacity:1,translate:'0px 0px'}],timing);viewerNavigation.animations.push(title);}
          viewer.classList.add('is-project-switching');await Promise.all(viewerNavigation.animations.map(animation=>animation.finished.catch(()=>{})));
        }
        return true;
      }finally{
        if(token===viewerNavigation.token){clearViewerNavigationAnimations();viewerNavigation.busy=false;viewerStage.style.removeProperty('translate');viewer.removeAttribute('aria-busy');viewer.classList.remove('is-project-switching');syncViewerNavigation();if(focused===previousProjectButton||focused===nextProjectButton)focusWithoutScroll(focused);}
      }
    }
    viewerStage.addEventListener('touchstart',event=>{
      if(event.touches.length!==1){if(viewerNavigation.gesture){viewerNavigation.gesture=null;viewerStage.style.removeProperty('translate');}return;}
      if(!isMobileViewer()||!viewerProjectNavigationAllowed()||event.target.closest('button,a,input,textarea,select'))return;
      const touch=event.touches[0],offset=parseFloat(getComputedStyle(viewerStage).translate)||0;clearViewerNavigationAnimations();viewerStage.style.translate=`${offset}px 0px`;
      viewerNavigation.gesture={id:touch.identifier,startX:touch.clientX,startY:touch.clientY,lastX:touch.clientX,lastTime:event.timeStamp,velocity:0,offset,axis:null,dx:0};
    },{passive:true});
    viewerStage.addEventListener('touchmove',event=>{
      const gesture=viewerNavigation.gesture;if(!gesture)return;
      if(event.touches.length!==1||!viewerProjectNavigationAllowed()){viewerNavigation.gesture=null;viewerStage.style.removeProperty('translate');return;}
      const touch=event.touches[0],dx=touch.clientX-gesture.startX,dy=touch.clientY-gesture.startY;
      if(!gesture.axis){if(Math.max(Math.abs(dx),Math.abs(dy))<10)return;if(Math.abs(dx)>Math.abs(dy)*1.3)gesture.axis='x';else{viewerNavigation.gesture=null;viewerStage.style.removeProperty('translate');return;}}
      if(event.cancelable)event.preventDefault();hideViewerSwipeHint();const dt=Math.max(1,event.timeStamp-gesture.lastTime),velocity=(touch.clientX-gesture.lastX)/dt;gesture.velocity+=(velocity-gesture.velocity)*(1-Math.exp(-dt/45));gesture.lastX=touch.clientX;gesture.lastTime=event.timeStamp;gesture.dx=dx;viewerStage.style.translate=`${gesture.offset+dx*.8}px 0px`;
    },{passive:false});
    viewerStage.addEventListener('touchend',event=>{
      const gesture=viewerNavigation.gesture;if(!gesture)return;viewerNavigation.gesture=null;
      if(gesture.axis!=='x')return;
      if(event.cancelable)event.preventDefault();viewerNavigation.suppressClickUntil=performance.now()+450;
      const velocity=gesture.velocity*Math.exp(-Math.max(0,event.timeStamp-gesture.lastTime)/90),commit=Math.abs(gesture.dx)>Math.min(76,innerWidth*.2)||(Math.abs(velocity)>.5&&Math.abs(gesture.dx)>26);
      if(commit)navigateViewerProject(gesture.dx<0?1:-1);else returnViewerSwipe();
    },{passive:false});
    viewerStage.addEventListener('touchcancel',()=>{if(viewerNavigation.gesture){viewerNavigation.gesture=null;returnViewerSwipe();}},{passive:true});
    viewer.addEventListener('click',event=>{if(performance.now()<viewerNavigation.suppressClickUntil&&event.target.closest('.viewer-stage')){event.preventDefault();event.stopImmediatePropagation();}},{capture:true});
    window.addEventListener('resize',()=>{if(viewerNavigation.gesture||viewerNavigation.busy)cancelViewerNavigation();if(lightbox.open){syncViewerNavigation();warmViewerProjects();}},{passive:true});
    document.addEventListener('visibilitychange',()=>{if(document.hidden&&(viewerNavigation.gesture||viewerNavigation.busy))cancelViewerNavigation();});
    reducedMotion.addEventListener('change',()=>{
      if(!reducedMotion.matches)return;
      viewerNavigation.gesture=null;
      if(viewerNavigation.busy)viewerNavigation.animations.forEach(animation=>animation.finish());
      else{clearViewerNavigationAnimations();viewerStage.style.removeProperty('translate');if(lightbox.open)syncViewerNavigation();}
    });

    const focusable = (root) => $$('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])', root)
      .filter((element) => !element.closest('[hidden], [inert]') && element.getClientRects().length > 0);
    const focusWithoutScroll = (element) => {
      if (element && typeof element.focus === 'function' && element.isConnected && !element.closest('[hidden], [inert]')) {
        element.focus({ preventScroll: true });
      }
    };
    const setInert = (element, value) => {
      if (element) element.inert = value;
    };

    function syncGalleryAvailability() {
      const covered = state.view !== 'projects' || lightbox.open || state.menuOpen || exploreMenuMotion.active;
      const returningToGallery = lightbox.closing && state.view === 'projects' && !state.menuOpen;
      if (covered && state.filtersOpen) setFiltersOpen(false);
      setInert(galleryRoot, covered);
      tools.forEach((element) => {
        element.hidden = covered && !returningToGallery && !exploreMenuMotion.active;
        element.inert = covered;
      });
      if (gallery) gallery.setPaused(covered || document.hidden);
      panels.forEach((panel) => {
        panel.inert = !panel.classList.contains('is-open') || state.menuOpen || lightbox.open;
      });
      setInert(header, lightbox.open);
      setInert(footer, lightbox.open || state.menuOpen&&!exploreMenuMotion.active);
      approvedFilter?.refresh();
    }

    function animateFilterDisclosure(open,wasOpen,start){
      if(approvedFilter){approvedFilter.set(open);return;}
      const {painted,opacity,radiusX,radiusY,contentOpacity,contentFilter}=start,interrupted=Boolean(filterMotion.panel),startLink=filterMotion.skin?filterMotion.link:open?1:0;
      clearTimeout(filterMotion.timer);
      cancelAnimationFrame(filterMotion.frame);filterMotion.skin?.remove();filterMotion.skin=null;filterDisclosure.classList.remove('is-liquid');
      for(const key of ['panel','content','button']){filterMotion[key]?.cancel();filterMotion[key]=null;}
      if(reducedMotion.matches||typeof filterOptions.animate!=='function')return;
      const target=filterOptions.getBoundingClientRect(),button=filterToggle.getBoundingClientRect(),from=wasOpen||interrupted?painted:button,to=open?target:button;
      const spring=(t,frequency,damping)=>{const phase=frequency*Math.sqrt(1-damping*damping);return 1-Math.exp(-damping*frequency*t)*(Math.cos(phase*t)+damping/Math.sqrt(1-damping*damping)*Math.sin(phase*t));};
      const progress=(t,frequency,damping)=>spring(t,frequency,damping)/spring(1,frequency,damping),mix=(a,b,t)=>a+(b-a)*t,frames=[],rects=[];
      for(let index=0;index<=48;index++){
        const t=index/48,travel=progress(t,15,.85),wide=progress(t,15,.66),tall=progress(t,14,.63),width=mix(from.width,to.width,wide),height=mix(from.height,to.height,tall);
        const x=mix(from.x+from.width/2,to.x+to.width/2,travel)-(target.x+target.width/2),y=mix(from.y+from.height/2,to.y+to.height/2,travel)-(target.y+target.height/2);
        const rx=mix(wasOpen||interrupted?radiusX:target.width/2,open?12:target.width/2,travel),ry=mix(wasOpen||interrupted?radiusY:target.height/2,open?12:target.height/2,travel);
        frames.push({offset:t,transform:`translate3d(${x}px,${y}px,0) scale(${width/target.width},${height/target.height})`,borderRadius:`${rx}px / ${ry}px`,opacity:open?mix(wasOpen||interrupted?Number(opacity):0,1,Math.min(1,t*5)):mix(Number(opacity),0,Math.max(0,(t-.45)/.55)),visibility:'visible'});
        rects.push({x:target.x+target.width/2+x-width/2,y:target.y+target.height/2+y-height/2,width,height,rx:rx*width/target.width,ry:ry*height/target.height});
      }
      const timing={duration:open?620:500,easing:'linear',fill:'both'},started=document.timeline.currentTime;
      filterMotion.panel=filterOptions.animate(frames,timing);
      filterMotion.content=filterOptions.firstElementChild.animate(open?[{opacity:interrupted?contentOpacity:0,filter:interrupted?contentFilter:'blur(5px)',offset:0},{opacity:interrupted?contentOpacity:0,filter:'blur(4px)',offset:.18},{opacity:1,filter:'blur(0px)',offset:.7},{opacity:1,filter:'blur(0px)',offset:1}]:[{opacity:contentOpacity,filter:contentFilter},{opacity:0,filter:'blur(4px)',offset:.3},{opacity:0,filter:'blur(4px)'}],timing);
      filterMotion.button=filterToggle.animate([{transform:'scale(1)'},{transform:'scale(.96,1.05)',offset:.16},{transform:'scale(1.025,.98)',offset:.48},{transform:'scale(1)'}],timing);
      for(const key of ['panel','content','button'])filterMotion[key].startTime=started;
      animateFilterSkin(rects,button,open,startLink,timing.duration);
      filterMotion.timer=setTimeout(()=>{cancelAnimationFrame(filterMotion.frame);filterMotion.skin?.remove();filterMotion.skin=null;filterDisclosure.classList.remove('is-liquid');for(const key of ['panel','content','button']){filterMotion[key]?.cancel();filterMotion[key]=null;}},timing.duration+20);
    }

    function animateFilterSkin(rects,button,open,startLink,duration){
      const left=Math.max(0,Math.min(button.x,...rects.map(r=>r.x))-36),top=Math.max(0,Math.min(button.y,...rects.map(r=>r.y))-36),right=Math.min(innerWidth,Math.max(button.right,...rects.map(r=>r.x+r.width))+36),bottom=Math.min(innerHeight,Math.max(button.bottom,...rects.map(r=>r.y+r.height))+36);
      const skin=filterMotion.skin=document.createElement('div');skin.className='filter-liquid-skin';skin.setAttribute('aria-hidden','true');Object.assign(skin.style,{left:left+'px',top:top+'px',width:right-left+'px',height:bottom-top+'px'});body.append(skin);
      const mix=(a,b,t)=>a+(b-a)*t,smooth=(a,b,t)=>{const p=Math.max(0,Math.min(1,(t-a)/(b-a)));return p*p*(3-2*p);};
      const ellipse=(cx,cy,rx,ry)=>`M${cx+rx} ${cy}A${rx} ${ry} 0 1 1 ${cx-rx} ${cy}A${rx} ${ry} 0 1 1 ${cx+rx} ${cy}Z`;
      const rounded=rect=>{const x=rect.x-left,y=rect.y-top,w=rect.width,h=rect.height,rx=Math.max(.1,Math.min(w/2,rect.rx)),ry=Math.max(.1,Math.min(h/2,rect.ry));return`M${x+rx} ${y}H${x+w-rx}A${rx} ${ry} 0 0 1 ${x+w} ${y+ry}V${y+h-ry}A${rx} ${ry} 0 0 1 ${x+w-rx} ${y+h}H${x+rx}A${rx} ${ry} 0 0 1 ${x} ${y+h-ry}V${y+ry}A${rx} ${ry} 0 0 1 ${x+rx} ${y}Z`;};
      const paint=()=>{
        if(!filterMotion.panel||filterMotion.skin!==skin)return;
        const t=Math.max(0,Math.min(1,Number(filterMotion.panel.currentTime||0)/duration)),position=t*48,index=Math.min(47,Math.floor(position)),fraction=position-index,a=rects[index],b=rects[index+1],rect={};
        for(const key of ['x','y','width','height','rx','ry'])rect[key]=mix(a[key],b[key],fraction);
        const link=filterMotion.link=open?startLink*(1-smooth(.3,.56,t)):mix(startLink,1,smooth(.12,.48,t));
        const pull=Math.sin(Math.PI*Math.min(1,t/.56))**2*.11,recoil=t>.44?Math.sin((t-.44)*Math.PI*7)*Math.exp(-(t-.44)*9)*.045:0,r=button.width/2,cx=button.x+r-left,cy=button.y+button.height/2-top;
        let shape=ellipse(cx,cy,r*(1-pull*.5+recoil),button.height/2*(1+pull-recoil))+rounded(rect);
        if(link>.002){
          const bx=rect.x+rect.width/2-left,by=rect.y+rect.height/2-top,direction=by<cy?-1:1,dx=bx-cx,dy=by-cy,distance=Math.hypot(dx,dy)||1,ux=dx/distance,uy=dy/distance,vx=-uy,vy=ux;
          const start={x:cx+ux*r*.62,y:cy+uy*r*.62},end={x:Math.max(rect.x-left+Math.min(rect.width*.25,rect.rx),Math.min(rect.x+rect.width-left-Math.min(rect.width*.25,rect.rx),cx)),y:by-direction*rect.height*.43},length=Math.hypot(end.x-start.x,end.y-start.y),middle={x:(start.x+end.x)/2,y:(start.y+end.y)/2},wa=r*.67,wb=Math.min(r*.7,rect.width*.23),neck=Math.max(.2,r*.38*link**1.5);
          const point=(p,side,width)=>`${p.x+vx*side*width} ${p.y+vy*side*width}`,offset=(p,along)=>({x:p.x+ux*along,y:p.y+uy*along});
          // All three contours use the same winding: one continuous frosted surface.
          if((end.x-start.x)*ux+(end.y-start.y)*uy>0)shape+=`M${point(start,-1,wa)}C${point(offset(start,length*.3),-1,wa)} ${point(offset(middle,-length*.18),-1,neck)} ${point(middle,-1,neck)}C${point(offset(middle,length*.18),-1,neck)} ${point(offset(end,-length*.3),-1,wb)} ${point(end,-1,wb)}L${point(end,1,wb)}C${point(offset(end,-length*.3),1,wb)} ${point(offset(middle,length*.18),1,neck)} ${point(middle,1,neck)}C${point(offset(middle,-length*.18),1,neck)} ${point(offset(start,length*.3),1,wa)} ${point(start,1,wa)}Z`;
        }
        skin.style.clipPath=`path('${shape}')`;
        const bar=filterDisclosure.closest('.filter-bar');skin.style.opacity=bar.hidden||state.menuOpen||lightbox.open?'0':getComputedStyle(bar).opacity;
        if(t<1)filterMotion.frame=requestAnimationFrame(paint);
      };
      paint();filterDisclosure.classList.add('is-liquid');
    }

    function setFiltersOpen(open, { restoreFocus = false, focusActive = false } = {}) {
      if (!filterDisclosure || !filterToggle || !filterOptions) return;
      const wasOpen=state.filtersOpen;
      const style=getComputedStyle(filterOptions),contentStyle=getComputedStyle(filterOptions.firstElementChild),radius=style.borderTopLeftRadius.split(' ').map(parseFloat),start={painted:filterOptions.getBoundingClientRect(),opacity:style.opacity,radiusX:radius[0]||12,radiusY:radius[1]||radius[0]||12,contentOpacity:contentStyle.opacity,contentFilter:contentStyle.filter};
      state.filtersOpen = Boolean(open && state.view === 'projects' && !state.menuOpen && !lightbox.open);
      filterDisclosure.classList.toggle('is-open', state.filtersOpen);
      if(wasOpen!==state.filtersOpen)animateFilterDisclosure(state.filtersOpen,wasOpen,start);
      filterToggle.setAttribute('aria-expanded', String(state.filtersOpen));
      const active = $('[data-filter][aria-pressed="true"]', filterOptions);
      const categoryLabel = active ? active.textContent.trim() : 'Todos';
      filterToggle.setAttribute('aria-label', state.filtersOpen ? 'Fechar filtros' : `Filtrar projetos: ${categoryLabel}`);
      filterOptions.inert = !state.filtersOpen;
      filterOptions.setAttribute('aria-hidden', String(!state.filtersOpen));
      if (state.filtersOpen && focusActive) focusWithoutScroll(active || $('[data-filter]', filterOptions));
      else if (!state.filtersOpen && restoreFocus) focusWithoutScroll(filterToggle);
    }

    function syncNavigationPresentation(){
      const reveal=state.view==='projects'&&(state.mode==='free'||state.mode==='grid');
      body.classList.toggle('has-explore-menu',reveal);
      burger?.setAttribute('aria-controls',reveal?'exploreMenuContent':'mobileNav');
    }


    // Mobile-only marquee: the accessible heading keeps its original layout and reveal.
    const mobileNameLoop={host:null,rows:[],frame:0,lastTime:0,speed:0,elapsed:0,started:false,visible:true,observer:null};
    function pauseMobileNameLoop(){cancelAnimationFrame(mobileNameLoop.frame);mobileNameLoop.frame=0;mobileNameLoop.lastTime=0;}
    function resetMobileNameLoop(){pauseMobileNameLoop();mobileNameLoop.started=false;mobileNameLoop.speed=0;mobileNameLoop.elapsed=0;mobileNameLoop.rows.forEach(row=>row.distance=0);$('#exploreNameStage')?.classList.remove('is-mobile-name-looping');paintMobileNameLoop();}
    function paintMobileNameLoop(){for(const row of mobileNameLoop.rows){if(!row.period)continue;const offset=(row.distance%row.period)*row.direction/row.scale;row.track.style.transform='translate3d('+(row.origin+offset)+'px,0,0)';}}
    function runMobileNameLoop(now){mobileNameLoop.frame=0;if(!mobileNameLoop.started||!mobileNameLoop.visible||document.hidden||reducedMotion.matches||!state.menuOpen||document.documentElement.clientWidth>768){mobileNameLoop.lastTime=0;return;}const dt=mobileNameLoop.lastTime?Math.max(0,Math.min(.05,(now-mobileNameLoop.lastTime)/1000)):0;mobileNameLoop.lastTime=now;mobileNameLoop.elapsed+=dt;const ramp=Math.min(1,mobileNameLoop.elapsed/2.4);const target=30*ramp*ramp*ramp*(10+ramp*(-15+6*ramp));mobileNameLoop.speed+=(target-mobileNameLoop.speed)*(1-Math.exp(-dt/.55));for(const row of mobileNameLoop.rows)row.distance=((row.distance+mobileNameLoop.speed*dt)%row.period+row.period)%row.period;paintMobileNameLoop();mobileNameLoop.frame=requestAnimationFrame(runMobileNameLoop);}
    function wakeMobileNameLoop(){if(mobileNameLoop.started&&mobileNameLoop.visible&&!mobileNameLoop.frame&&!document.hidden&&!reducedMotion.matches&&state.menuOpen&&document.documentElement.clientWidth<=768)mobileNameLoop.frame=requestAnimationFrame(runMobileNameLoop);}
    function startMobileNameLoop(allowOpening=false){if(document.documentElement.clientWidth>768||reducedMotion.matches||!state.menuOpen||(!allowOpening&&exploreMenuMotion.animation)||!mobileNameLoop.rows.length)return;mobileNameLoop.started=true;$('#exploreNameStage').classList.add('is-mobile-name-looping');wakeMobileNameLoop();}
    function layoutMobileNameLoop(){
      const stage=$('#exploreNameStage'),name=$('#exploreAboutName');if(!stage||!name)return;
      if(document.documentElement.clientWidth>768||reducedMotion.matches){resetMobileNameLoop();mobileNameLoop.host?.remove();mobileNameLoop.host=null;mobileNameLoop.rows=[];stage.classList.remove('has-mobile-name-loops');return;}
      const sources=[name.firstElementChild,name.lastElementChild],words=sources.map(el=>el.textContent),key=words.join('|');
      if(!mobileNameLoop.host||mobileNameLoop.host.dataset.words!==key){
        resetMobileNameLoop();mobileNameLoop.host?.remove();const host=document.createElement('div');host.className='mobile-name-loops';host.dataset.words=key;host.setAttribute('aria-hidden','true');mobileNameLoop.rows=[];
        sources.forEach((source,index)=>{const row=document.createElement('div'),scale=document.createElement('div'),track=document.createElement('div');row.className='mobile-name-loop-row';scale.className='mobile-name-loop-scale';track.className='mobile-name-loop-track';const sequence=index?['ILUSTRADOR',words[index],'DIRETOR DE ARTE',words[index]]:['ILUSTRADOR',words[index],'DESIGNER GRÁFICO',words[index]];for(let copy=0;copy<3;copy++){const cycle=document.createElement('span');cycle.className='mobile-name-loop-cycle';sequence.forEach((text,part)=>{const word=document.createElement('span');word.className=part%2===1?'mobile-loop-name':'mobile-loop-role';word.textContent=text;if(part%2===1){word.innerHTML=source.innerHTML;word.style.color=getComputedStyle(source).color;}else{const match=professionLines.findIndex(line=>line.toLocaleUpperCase('pt-BR')===text);if(match>=0){let start=professionLines.slice(0,match).reduce((sum,line)=>sum+line.length+1,0);const ranges=professionUnderlines.filter(r=>r.end>start&&r.start<start+text.length);for(const range of ranges)wrapMenuUnderline(word,Math.max(0,range.start-start),Math.min(text.length,range.end-start));if(professionBold.some(r=>r.start<=start&&r.end>=start+text.length))word.style.fontWeight='700';}}cycle.append(word);});track.append(cycle);}scale.append(track);row.append(scale);host.append(row);mobileNameLoop.rows.push({el:row,wrapper:scale,track,source,direction:index?1:-1,distance:0,scale:1,period:0,origin:0});});($('#exploreNameStretch')||stage).append(host);mobileNameLoop.host=host;
        if(!mobileNameLoop.observer){mobileNameLoop.observer=new IntersectionObserver(entries=>{mobileNameLoop.visible=entries.some(entry=>entry.isIntersecting);if(mobileNameLoop.visible)wakeMobileNameLoop();else pauseMobileNameLoop();},{root:exploreMenuContent,threshold:0});mobileNameLoop.observer.observe(stage);}
      }
      const viewport=document.documentElement.clientWidth,stretchScale=new DOMMatrix(getComputedStyle($('#exploreNameStretch')||stage).transform).a||1;
      for(const row of mobileNameLoop.rows){const style=getComputedStyle(row.source),scale=Number(row.source.style.getPropertyValue('--mobile-name-scale'))||1;Object.assign(row.el.style,{top:row.source.offsetTop+'px',height:row.source.offsetHeight+'px',fontSize:style.fontSize,fontFamily:style.fontFamily,fontWeight:style.fontWeight,lineHeight:style.lineHeight,letterSpacing:style.letterSpacing,color:style.color});row.el.style.setProperty('--loop-gap',Math.max(22,Math.min(42,viewport*.065))/scale+'px');row.wrapper.style.transform='scaleX('+scale+')';const cycle=row.track.firstElementChild,label=cycle.children[1],period=cycle.offsetWidth*scale;row.scale=scale;row.period=period;row.origin=viewport/2/scale-(cycle.offsetWidth+label.offsetLeft+label.offsetWidth/2);}
      stage.classList.add('has-mobile-name-loops');paintMobileNameLoop();if(mobileNameLoop.started)wakeMobileNameLoop();
    }
    document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseMobileNameLoop();else wakeMobileNameLoop();});
    reducedMotion.addEventListener('change',()=>{if(reducedMotion.matches)resetMobileNameLoop();if(exploreMenuMotion.active)layoutMobileNameLoop();});

    function formatMenuField(element,key){const f=menuSettings.fieldFormatting[key];if(!element||!f)return;const text=element.textContent,cuts=[...new Set([0,text.length,...[...f.boldRanges,...f.underlineRanges].flatMap(r=>[Math.min(text.length,r.start),Math.min(text.length,r.end)])])].sort((a,b)=>a-b),nodes=[];for(let i=0;i<cuts.length-1;i++){const a=cuts[i],b=cuts[i+1];if(b<=a)continue;const node=document.createElement('span');node.textContent=text.slice(a,b);if(f.boldRanges.some(r=>r.start<=a&&r.end>=b))node.style.fontWeight='700';if(f.underlineRanges.some(r=>r.start<=a&&r.end>=b))node.style.textDecoration='underline';nodes.push(node);}element.replaceChildren(...nodes);if(f.align!=='default'){applyMenuAlignment(element,f.align);element.dataset.independentAlign=f.align;}}
    function prepareExploreContent(){
      resetMobileNameLoop();
      const about=window.SAN_CONTENT?.about||{},name=$('#exploreAboutName'),copy=$('#exploreAboutCopy'),title=$('#exploreContactTitle');
      if(!name||!copy||!title)return;
      name.firstElementChild.textContent=about.firstName||'RAFAEL';
      name.lastElementChild.textContent=about.lastName||'SAN';
      name.classList.toggle('has-independent-name-align',['firstName','lastName'].some(key=>menuSettings.fieldFormatting[key].align!=='default'));
      formatMenuField(name.firstElementChild,'firstName');formatMenuField(name.lastElementChild,'lastName');formatMenuField($('.explore-about-heading>.explore-section-label'),'nameLabel');formatMenuField($('.explore-contact>.explore-section-label'),'contactLabel');
      name.setAttribute('aria-label',`${name.firstElementChild.textContent} ${name.lastElementChild.textContent}${professionLines.length?', '+professionLines.join(', '):''}`);
      setNameRoles(false);
      copy.replaceChildren();
      const appendText=(element,text)=>{
        let offset=0;for(const match of text.matchAll(/\*\*([\s\S]+?)\*\*/g)){
          element.append(document.createTextNode(text.slice(offset,match.index)));const strong=document.createElement('strong');strong.textContent=match[1];element.append(strong);offset=match.index+match[0].length;
        }element.append(document.createTextNode(text.slice(offset)));
      };
      for(const text of (about.firstText||$('.about-copy-first')?.textContent||'').split(/\n\s*\n/).filter(text=>text.trim())){const p=document.createElement('p');appendText(p,text.trim());copy.append(p);}
      const aboutRanges=Array.isArray(about.firstUnderlineRanges)?about.firstUnderlineRanges:siteSettings.textFormatting.legacyRanges(about.firstText||'',about.firstUnderline||'');
      for(const range of siteSettings.textFormatting.renderedRanges(about.firstText||'',aboutRanges))wrapMenuUnderline(copy.children[range.paragraph],range.start,range.end);
      applyMenuAlignment(copy,about.firstAlign==='default'||!about.firstAlign?'right':about.firstAlign);
      title.replaceChildren();
      (settings.contactTitle||siteSettings.defaults.contactTitle).split('\n').forEach((text,index)=>{const line=document.createElement('span');line.className=index?'is-emphasis':'';appendText(line,text);title.append(line);});
      const contactRaw=settings.contactTitle||siteSettings.defaults.contactTitle,contactRanges=Array.isArray(settings.contactUnderlineRanges)?settings.contactUnderlineRanges:siteSettings.textFormatting.legacyRanges(contactRaw,settings.contactUnderline||'',true);
      const segments=siteSettings.textFormatting.renderedRanges(contactRaw,contactRanges,true);let lineOffset=0;
      for(const line of title.children){for(const range of segments){const start=Math.max(0,range.start-lineOffset),end=Math.min(line.textContent.length,range.end-lineOffset);if(end>start)wrapMenuUnderline(line,start,end);}lineOffset+=line.textContent.length+1;}
      applyMenuAlignment(title,settings.contactAlign||'center');
      const form=$('#contactForm');
      if(form&&!exploreMenuMotion.formHome){exploreMenuMotion.formHome=document.createComment('contact-form-home');form.before(exploreMenuMotion.formHome);}
      if(form)$('#exploreContactForm').append(form);
      fitExploreTypography();
      prepareExploreReveals();
      layoutMobileNameLoop();
      requestAnimationFrame(resizeMessage);
    }

    function restoreExploreContent(){
      resetMobileNameLoop();
      setNameRoles(false);
      resetEmailLetters();
      const form=$('#contactForm');
      if(form&&exploreMenuMotion.formHome){exploreMenuMotion.formHome.after(form);requestAnimationFrame(resizeMessage);}
    }

    function applyMenuAlignment(element,alignment){element.style.textAlign=alignment.startsWith('justify-')?'justify':alignment;element.style.textAlignLast=alignment.startsWith('justify-')?alignment.slice(8):'auto';}

    function wrapMenuUnderline(element,start,end){
      if(!element||end<=start)return;const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT),nodes=[];let position=0;
      for(let node;node=walker.nextNode();){nodes.push({node,start:position,end:position+node.length});position+=node.length;}
      const first=nodes.find(item=>item.end>start),last=nodes.find(item=>item.end>=end);if(!first||!last)return;
      const range=document.createRange();range.setStart(first.node,start-first.start);range.setEnd(last.node,end-last.start);const underline=document.createElement('u');underline.append(range.extractContents());range.insertNode(underline);
    }

    function fitExploreTypography(){
      if(!exploreMenuContent)return;
      const context=document.createElement('canvas').getContext('2d');if(!context)return;
      const fit=(element,parts,family,max,tracking=0,scale=1)=>{
        let natural=0;
        for(const part of parts){context.font=`${part.weight} 100px ${family}`;natural+=context.measureText(part.text).width+part.text.length*tracking*100;}
        if(natural)element.style.fontSize=Math.min(max,element.clientWidth*100/natural)*scale+'px';
      };
      const name=$('#exploreAboutName'),nameFamily=getComputedStyle(name).fontFamily;
      const mobile=document.documentElement.clientWidth<=768;
      const nameParts=[{element:name.firstElementChild,weight:menuType.name.weight},{element:name.lastElementChild,weight:menuType.name.emphasisWeight}];
      if(mobile){
        const sizes=nameParts.map(part=>{context.font=`${part.weight} 100px ${nameFamily}`;return (parseFloat(getComputedStyle(name).width)||name.clientWidth)*100/(context.measureText(part.element.textContent).width+part.element.textContent.length*menuType.name.letterSpacing*100);});
        const naturalSize=Math.max(...sizes.filter(Number.isFinite)),size=naturalSize*menuType.name.scale/100;
        name.style.fontSize=size+'px';
        nameParts.forEach((part,index)=>part.element.style.setProperty('--mobile-name-scale',String(sizes[index]/naturalSize)));
      }else{
        nameParts.forEach(part=>part.element.style.removeProperty('--mobile-name-scale'));
        fit(name,nameParts.map(part=>({text:part.element.textContent,weight:part.weight})),nameFamily,Infinity,menuType.name.letterSpacing,menuType.name.scale/100);
      }
      const title=$('#exploreContactTitle'),family=getComputedStyle(title).fontFamily;
      const largest=Math.max(...[...title.children].flatMap((line,index)=>{
        context.font=`${index||line.querySelector('strong')?menuType.contact.emphasisWeight:menuType.contact.weight} 100px ${family}`;
        const words=line.textContent.trim().split(/\s+/),middle=Math.ceil(words.length/2);
        const lines=mobile&&words.length>1?[words.slice(0,middle).join(' '),words.slice(middle).join(' ')]:[line.textContent];
        return lines.map(text=>context.measureText(text).width+text.length*menuType.contact.letterSpacing*100);
      }));
      if(largest)title.style.fontSize=(title.getBoundingClientRect().width-(mobile?.5:0))*100/largest*menuType.contact.scale/100+'px';
      const inkSpace=(element)=>{
        const style=getComputedStyle(element),size=parseFloat(style.fontSize),line=parseFloat(style.lineHeight)||size;
        context.font=`${style.fontWeight} ${size}px ${style.fontFamily}`;
        const ink=context.measureText(element.textContent),ascent=ink.fontBoundingBoxAscent??size*.73,descent=ink.fontBoundingBoxDescent??size*.16;
        const baseline=(line-ascent-descent)/2+ascent;
        return {before:baseline-ink.actualBoundingBoxAscent,after:line-baseline-ink.actualBoundingBoxDescent,left:-ink.actualBoundingBoxLeft};
      };
      const heading=$('.explore-about-heading'),copy=$('#exploreAboutCopy'),eu=$('.explore-about-heading>.explore-section-label'),contact=$('.explore-contact>.explore-section-label');
      const firstNameInk=inkSpace(name.firstElementChild),lastNameInk=inkSpace(name.lastElementChild),euInk=inkSpace(eu),contactInk=inkSpace(contact),firstTitleInk=title.firstElementChild?inkSpace(title.firstElementChild):{before:0,after:0};
      heading.style.setProperty('--intro-label-correction',contactInk.after-euInk.after+firstTitleInk.before-firstNameInk.before+'px');
      if(mobile){
        const scale=Number(name.firstElementChild.style.getPropertyValue('--mobile-name-scale'))||1;
        heading.style.setProperty('--intro-label-inset',Math.max(0,firstNameInk.left*scale-euInk.left)+'px');
      }
      if(copy.firstElementChild)copy.style.setProperty('--intro-font-space',Math.max(0,lastNameInk.after+inkSpace(copy.firstElementChild).before)+'px');
      copy.style.removeProperty('margin-top');
      const introSpace=parseFloat(copy.style.getPropertyValue('--intro-font-space'))||0,baseMargin=parseFloat(getComputedStyle(copy).marginTop)||0;
      copy.style.marginTop=(introSpace+baseMargin)*(mobile?1.2:1)*menuSettings[mobile?'introGapMobile':'introGapDesktop']/100-introSpace+'px';
      const titleGap=title.children[1]?Math.max(0,firstTitleInk.after+inkSpace(title.children[1]).before):0;
      title.style.setProperty('--contact-line-overlap',titleGap*(1-(mobile?1:.32)*menuSettings[mobile?'contactGapMobile':'contactGapDesktop']/100)+'px');
      const nameStage=$('#exploreNameStage'),roles=$('#exploreNameRoles');
      layoutRoleWords();
      name.tabIndex=mobile||!menuSettings.rolesEnabled||!professionLines.length?-1:0;
      if(mobile)setNameRoles(false);
      else if(nameStage&&roles&&finePointer.matches){
        const size=parseFloat(getComputedStyle(name).fontSize),widths=nameParts.map(part=>{context.font=`${part.weight} ${size}px ${nameFamily}`;return context.measureText(part.element.textContent).width+part.element.textContent.length*menuType.name.letterSpacing*size;});
        const bias=(widths[1]-widths[0])/2,gap=roles.offsetWidth+32;
        nameStage.style.setProperty('--name-split-left',bias-gap/2+'px');
        nameStage.style.setProperty('--name-split-right',bias+gap/2+'px');
        nameStage.style.setProperty('--roles-center-y',(Math.min(firstNameInk.before,lastNameInk.before)-Math.min(firstNameInk.after,lastNameInk.after))/2+'px');
        const roleStyle=getComputedStyle(roles);
        context.font=`${menuType.roles.weight} ${roleStyle.fontSize} ${roleStyle.fontFamily}`;
        const roleInk=[...roles.children].map(line=>context.measureText(line.textContent));
        const firstOffset=roleInk.length>=3?roleInk[1].actualBoundingBoxDescent+roleInk[2].actualBoundingBoxAscent-roleInk[0].actualBoundingBoxDescent-roleInk[1].actualBoundingBoxAscent:0;
        roles.style.setProperty('--roles-first-offset',Math.max(0,firstOffset)+'px');
      }
      const email=$('.explore-email');fit(email,[{text:email.textContent,weight:menuType.email.weight}],getComputedStyle(email).fontFamily,Infinity,menuType.email.letterSpacing,menuType.email.scale/100);
      layoutEmailLetters();
      layoutMobileNameLoop();
    }

    function setNameRoles(open){
      const active=Boolean(open&&menuSettings.rolesEnabled&&professionLines.length&&state.menuOpen&&finePointer.matches&&document.documentElement.clientWidth>768);
      $('#exploreNameStage')?.classList.toggle('is-open',active);
      if(!active)for(const word of roleWords){clearTimeout(word.resetTimer);setRoleWordWeight(word,menuType.roles.weight,true);}
    }

    function measureRoleWord(word,weight,style){let width=0;for(const segment of word.segments||[{text:word.text,bold:false}]){roleFontContext.font=`${segment.bold?700:weight} 100px ${style.fontFamily}`;width+=roleFontContext.measureText(segment.text).width+segment.text.length*menuType.roles.letterSpacing*100;}return width;}
    function setRoleWordWeight(word,weight,returning){
      if(returning!==undefined)word.glyph.classList.toggle('is-weight-returning',returning);
      if(!roleFontContext)return;const style=getComputedStyle($('#exploreNameRoles'));
      roleFontContext.font=`${weight} 100px ${style.fontFamily}`;
      const width=measureRoleWord(word,weight,style);
      word.weight=weight;word.glyph.style.fontWeight=String(weight);word.glyph.style.scale=`${width&&word.baseWidth?word.baseWidth/width:1} 1`;
    }
    function layoutRoleWords(){
      if(!roleFontContext)return;const style=getComputedStyle($('#exploreNameRoles'));
      roleFontContext.font=`${menuType.roles.weight} 100px ${style.fontFamily}`;
      for(const word of roleWords){word.baseWidth=measureRoleWord(word,menuType.roles.weight,style);word.element.style.width=word.baseWidth/100+'em';setRoleWordWeight(word,word.weight);roleFontContext.font=`${menuType.roles.weight} 100px ${style.fontFamily}`;}
    }

    $('#exploreAboutName')?.addEventListener('pointerenter',event=>{if(event.pointerType!=='touch')setNameRoles(true);});
    $('#exploreNameStage')?.addEventListener('pointerleave',()=>setNameRoles(false));
    $('#exploreAboutName')?.addEventListener('focus',()=>setNameRoles(true));
    $('#exploreAboutName')?.addEventListener('blur',()=>setNameRoles(false));
    finePointer.addEventListener('change',()=>{if(!finePointer.matches)setNameRoles(false);});
    document.fonts?.addEventListener('loadingdone',()=>{if(exploreMenuMotion.active)fitExploreTypography();});

    function setEmailLetterWeight(letter,weight,returning){
      if(returning!==undefined)letter.glyph.classList.toggle('is-weight-returning',returning);
      letter.weight=weight;
      letter.glyph.style.fontWeight=String(weight);
      letter.glyph.style.removeProperty('transform');
      letter.glyph.style.removeProperty('scale');
    }

    function layoutEmailLetters(){
      const email=$('.explore-email'),text=email?.querySelector('.explore-email-text');
      if(!text||!emailFontContext)return;
      let total=0;
      for(const letter of emailLetters){
        emailFontContext.font=`${letter.baseWeight} 100px ${getComputedStyle(email).fontFamily}`;
        letter.baseWidth=emailFontContext.measureText(letter.character).width;
        letter.element.style.width=(letter.baseWidth/100+menuType.email.letterSpacing)+'em';
        total+=letter.baseWidth+menuType.email.letterSpacing*100;
        setEmailLetterWeight(letter,letter.weight);
      }
      const width=total*parseFloat(getComputedStyle(email).fontSize)/100;
      text.style.scale=`${width?email.getBoundingClientRect().width/width:1} 1`;
    }

    function resetEmailLetters(){
      emailLetters.forEach(letter=>{clearTimeout(letter.resetTimer);setEmailLetterWeight(letter,letter.baseWeight,true);});
    }

    function animateEmailLetter(letter){
      if(reducedMotion.matches||!menuSettings.emailAnimation)return;
      clearTimeout(letter.resetTimer);
      const weights=siteSettings.menuFontWeights(menuType.email.font).filter(weight=>weight!==letter.weight);
      if(weights.length)setEmailLetterWeight(letter,weights[Math.floor(Math.random()*weights.length)],false);
    }
    function returnEmailLetter(letter){
      clearTimeout(letter.resetTimer);letter.resetTimer=setTimeout(()=>setEmailLetterWeight(letter,letter.baseWeight,true),menuSettings.emailDelay);
    }

    const email=$('.explore-email'),emailText=email?.querySelector('.explore-email-text');
    if(emailText){
      const address=emailText.textContent;const alignment=menuSettings.fieldFormatting.emailAddress.align;if(alignment!=='default')email.dataset.independentAlign=alignment;
      email.setAttribute('aria-label',`Enviar e-mail para ${address}`);
      emailText.setAttribute('aria-hidden','true');
      emailText.replaceChildren();
      for(const [index,character] of [...address].entries()){
        const element=document.createElement('span'),glyph=document.createElement('span');
        element.className='explore-email-letter';glyph.className='explore-email-glyph';glyph.textContent=character;
        element.append(glyph);emailText.append(element);
        const f=menuSettings.fieldFormatting.emailAddress,baseWeight=f.boldRanges.some(r=>r.start<=index&&r.end>index)?700:menuType.email.weight;if(f.underlineRanges.some(r=>r.start<=index&&r.end>index))glyph.style.textDecoration='underline';const letter={element,glyph,character,baseWidth:0,baseWeight,weight:baseWeight,resetTimer:0};emailLetters.push(letter);
        element.addEventListener('pointerenter',event=>{
          if(event.pointerType==='touch'||!finePointer.matches||reducedMotion.matches||!menuSettings.emailAnimation)return;
          animateEmailLetter(letter);
        });
        const returnToOriginal=()=>returnEmailLetter(letter);
        element.addEventListener('pointerleave',returnToOriginal);
        element.addEventListener('pointercancel',returnToOriginal);
      }
      let touch=null,suppressClickUntil=0;
      // Horizontal strokes animate the letters; vertical swipes keep native scrolling.
      const traceLetters=(from,to)=>{
        for(const letter of emailLetters){
          if(touch.visited.has(letter))continue;
          const rect=letter.element.getBoundingClientRect();let low=0,high=1;
          for(const [axis,min,max]of [['x',rect.left,rect.right],['y',rect.top,rect.bottom]]){
            const delta=to[axis]-from[axis];
            if(Math.abs(delta)<.001){if(from[axis]<min||from[axis]>max){high=-1;break;}}
            else{const a=(min-from[axis])/delta,b=(max-from[axis])/delta;low=Math.max(low,Math.min(a,b));high=Math.min(high,Math.max(a,b));}
          }
          if(high>=low){touch.visited.add(letter);animateEmailLetter(letter);returnEmailLetter(letter);}
        }
      };
      email.addEventListener('pointerdown',event=>{
        if(event.pointerType!=='touch'||reducedMotion.matches||!menuSettings.emailAnimation)return;
        suppressClickUntil=0;
        const point={x:event.clientX,y:event.clientY};touch={id:event.pointerId,start:point,last:point,visited:new Set()};traceLetters(point,point);
      },{passive:true});
      email.addEventListener('pointermove',event=>{
        if(!touch||touch.id!==event.pointerId)return;
        const point={x:event.clientX,y:event.clientY};traceLetters(touch.last,point);touch.last=point;
        if(Math.hypot(point.x-touch.start.x,point.y-touch.start.y)>8)suppressClickUntil=performance.now()+450;
      },{passive:true});
      const finishTouch=event=>{if(touch?.id===event.pointerId){touch.visited.forEach(returnEmailLetter);touch=null;}};
      email.addEventListener('pointerup',finishTouch,{passive:true});email.addEventListener('pointercancel',finishTouch,{passive:true});
      email.addEventListener('click',event=>{if(performance.now()<suppressClickUntil)event.preventDefault();});
    }

    function layoutExplorePreview(){
      const width=document.documentElement.clientWidth,mobile=width<=768,margin=mobile?0:16;
      const height=mobile&&exploreMenuMotion.layoutWidth===width&&exploreMenuMotion.layoutHeight?exploreMenuMotion.layoutHeight:innerHeight;
      exploreMenuMotion.layoutWidth=width;exploreMenuMotion.layoutHeight=height;
      body.style.setProperty('--menu-layout-height',height+'px');
      body.style.setProperty('--menu-credit-safe-bottom',Math.ceil((footer?.getBoundingClientRect().height||64)+8)+'px');
      const scale=(width-margin*2)/width,previewHeight=mobile?Math.min(280,Math.max(160,height*.26))*.85*menuSettings.previewHeightMobile/100:Math.min(360,Math.max(220,height*.32))*menuSettings.previewHeightDesktop/100;
      const top=(height-previewHeight/scale)/2,scroll=exploreMenuContent?.scrollTop||0;
      body.style.setProperty('--menu-gallery-scale',String(scale));
      body.style.setProperty('--menu-gallery-shift',`${margin-top*scale}px`);
      galleryRoot.style.setProperty('--menu-scroll-top',scroll+'px');
      body.style.setProperty('--menu-gallery-clip',`inset(${top}px 0 ${top}px round ${mobile?'0 0 12px 12px':'24px'})`);
      body.style.setProperty('--menu-preview-bottom',`${margin+previewHeight}px`);
      const notchWidth=(mobile?Math.min(340,width*.62):Math.min(340,Math.max(100,width*.158)))/scale,notchHeight=(mobile?Math.min(54,Math.max(26,width*.085)):Math.min(54,Math.max(18,width*.025)))/scale;
      body.style.setProperty('--menu-notch-width',notchWidth+'px');body.style.setProperty('--menu-notch-height',notchHeight*64/60+'px');body.style.setProperty('--menu-notch-cap-height',notchHeight+'px');
      body.style.setProperty('--menu-notch-left',Math.max(0,(width*(mobile?.04:.08)-margin)/scale)+'px');body.style.setProperty('--menu-notch-top',height-top-notchHeight+'px');
      body.style.setProperty('--menu-notch-mask','url("data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 64" preserveAspectRatio="none"><path d="M0 60C12 60 20 57 20 44C20 20 36 0 60 0H280C304 0 320 20 320 44C320 57 328 60 340 60V64H0Z"/></svg>')+'")');
      if(window.SanLiquidGlass?.menuOutline)body.style.setProperty('--menu-integrated-clip',window.SanLiquidGlass.menuOutline({width,height,edges:[top,0,top,0],radii:mobile?[0,0,12,12]:[24,24,24,24],notch:{left:Math.max(0,(width*(mobile?.04:.08)-margin)/scale),width:notchWidth,height:notchHeight}}));
      const accent=menuSettings.aboutBackground||getComputedStyle(root).getPropertyValue('--accent').trim();
      if(/^#[a-f\d]{6}$/i.test(accent))body.style.setProperty('--menu-accent-rgb',accent.slice(1).match(/../g).map(pair=>parseInt(pair,16)).join(' '));
    }

    function updateExploreTheme(){
      if(!state.menuOpen)return;
      const label=$('.explore-contact>.explore-section-label'),anchor=label&&!label.hidden?label:$('.explore-contact'),box=anchor.getBoundingClientRect();
      const offset=label&&!label.hidden?new DOMMatrix(getComputedStyle(label).transform).m42:0,center=box.top-offset+box.height/2,active=body.classList.contains('explore-contact-theme');
      const contactTheme=exploreMenuContent.scrollTop>8&&center<innerHeight*.5+(active?8:0);
      body.classList.toggle('explore-contact-theme',contactTheme);
      root.classList.toggle('explore-contact-theme',contactTheme);
    }

    function prepareExploreReveals(){
      exploreMenuMotion.revealObserver?.disconnect();
      const entries=[[$('#exploreAboutName').firstElementChild,0],[$('#exploreAboutName').lastElementChild,140],[$('.explore-about-heading>.explore-section-label'),260],...$$('#exploreAboutCopy p').map((el,index)=>[el,360+index*90]),[$('.explore-contact>.explore-section-label'),0],...$$('#exploreContactTitle>span').map((el,index)=>[el,100+index*100]),...$$('#contactForm .field').filter(el=>!el.closest('.contact-honeypot')).map((el,index)=>[el,index*70]),[$('#contactForm .contact-submit'),140],[$('.explore-email'),0],[$('.explore-type-credit'),80]];
      if(document.documentElement.clientWidth<=768)mobileNameLoop.rows.forEach(row=>{row.el.classList.remove('menu-reveal','is-revealed');row.el.style.removeProperty('--reveal-delay');});
      const observer=exploreMenuMotion.revealObserver=new IntersectionObserver(records=>{
        for(const record of records)if(record.isIntersecting){record.target.classList.add('is-revealed');observer.unobserve(record.target);}
      },{root:exploreMenuContent,rootMargin:'0px 0px -3% 0px',threshold:.03});
      for(const [element,delay] of entries){if(!element)continue;element.classList.add('menu-reveal');element.classList.remove('is-revealed');element.style.setProperty('--reveal-delay',delay+'ms');observer.observe(element);}
    }

    exploreMenuContent?.addEventListener('scroll',()=>{
      if(!exploreMenuMotion.active||exploreMenuMotion.scrollFrame)return;
      exploreMenuMotion.scrollFrame=requestAnimationFrame(()=>{exploreMenuMotion.scrollFrame=0;updateExploreTheme();galleryRoot.style.setProperty('--menu-scroll-top',exploreMenuContent.scrollTop+'px');startMobileNameLoop();});
    },{passive:true});
    exploreMenuContent?.addEventListener('click',event=>{const bottom=parseFloat(body.style.getPropertyValue('--menu-preview-bottom'))-exploreMenuContent.scrollTop;if(event.target===exploreMenuContent&&event.clientY<bottom)setMobileMenu(false,true);});
    document.fonts?.ready.then(()=>{if(exploreMenuMotion.active)fitExploreTypography();});

    function setExploreMenu(open,restoreFocus=false){
      open=Boolean(open&&!lightbox.open);
      if(open===state.menuOpen&&(!exploreMenuMotion.active||open))return;
      clearTimeout(exploreMenuMotion.timer);
      const current=getComputedStyle(galleryRoot),rect=galleryRoot.getBoundingClientRect(),matrix=new DOMMatrix(current.transform),center=document.documentElement.clientWidth/2;
      const wasActive=exploreMenuMotion.active,scrollOffset=open&&wasActive?exploreMenuContent.scrollTop:0;
      const contentVisual=getComputedStyle(exploreMenuContent),contentFrom={transform:contentVisual.transform,opacity:contentVisual.opacity};
      const from={transform:`matrix(${matrix.a},0,0,${matrix.d},${rect.left-center*(1-matrix.a)},${rect.top+scrollOffset})`,clipPath:window.SanLiquidGlass?.getMenuClip(galleryRoot)||current.clipPath,maskSize:current.maskSize,maskPosition:current.maskPosition,webkitMaskSize:current.webkitMaskSize,webkitMaskPosition:current.webkitMaskPosition};
      const width=document.documentElement.clientWidth;
      const nextHeight=open&&wasActive&&exploreMenuMotion.layoutWidth===width?exploreMenuMotion.layoutHeight:innerHeight;
      const heightChange=nextHeight-parseFloat(current.height);
      if(width<=768&&Math.abs(heightChange)>.1&&from.clipPath.startsWith('inset(')){
        const [inset,round]=from.clipPath.slice(6,-1).split(/\s+round\s+/),values=inset.trim().split(/\s+/).map(parseFloat);
        const top=values[0],right=values[1]??top,bottom=values[2]??top,left=values[3]??right;
        from.clipPath=`inset(${top}px ${right}px ${bottom+heightChange}px ${left}px${round?' round '+round:''})`;
      }
      exploreMenuMotion.animation?.cancel();exploreMenuMotion.animation=null;
      exploreMenuMotion.contentAnimation?.cancel();exploreMenuMotion.contentAnimation=null;
      exploreMenuMotion.nameAnimation?.cancel();exploreMenuMotion.nameAnimation=null;
      exploreMenuMotion.active=true;
      state.menuOpen=open;
      body.classList.add('explore-menu-is-active');
      root.classList.add('explore-menu-is-active');
      body.classList.toggle('explore-menu-is-closing',!open);
      if(open){
        if(!wasActive){exploreMenuMotion.layoutWidth=0;exploreMenuMotion.layoutHeight=0;body.classList.remove('explore-contact-theme');root.classList.remove('explore-contact-theme');exploreMenuContent.scrollTop=0;prepareExploreContent();}
        layoutExplorePreview();
        if(!wasActive){const size=`100% 100%,${body.style.getPropertyValue('--menu-notch-width')} ${body.style.getPropertyValue('--menu-notch-height')}`,position=`0px 0px,${body.style.getPropertyValue('--menu-notch-left')} ${nextHeight}px`;from.maskSize=from.webkitMaskSize=size;from.maskPosition=from.webkitMaskPosition=position;from.clipPath=`inset(0px 0px -${body.style.getPropertyValue('--menu-notch-cap-height')} 0px round 0px)`;}
      }
      const contentShift=Math.max(0,nextHeight+parseFloat(body.style.getPropertyValue('--menu-notch-cap-height'))-parseFloat(body.style.getPropertyValue('--menu-preview-bottom'))+exploreMenuContent.scrollTop);
      body.style.setProperty('--menu-content-shift',contentShift+'px');
      if(open&&!wasActive){contentFrom.transform=`translate3d(0,${contentShift}px,0)`;contentFrom.opacity='1';}
      body.classList.toggle('explore-menu-is-open',open);
      body.classList.toggle('menu-is-open',open);
      if(mobileNav){mobileNav.classList.remove('open');mobileNav.inert=true;mobileNav.setAttribute('aria-hidden','true');}
      if(exploreMenuContent){exploreMenuContent.inert=!open;exploreMenuContent.setAttribute('aria-hidden',String(!open));}
      if(burger){burger.classList.toggle('open',open);burger.setAttribute('aria-expanded',String(open));burger.setAttribute('aria-label',open?'Fechar menu':'Abrir menu');}
      header?.classList.toggle('is-menu-open',open);
      syncGalleryAvailability();
      const destination=getComputedStyle(galleryRoot),to={transform:destination.transform,clipPath:window.SanLiquidGlass?.getMenuClip(galleryRoot)||destination.clipPath,maskSize:destination.maskSize,maskPosition:destination.maskPosition,webkitMaskSize:destination.webkitMaskSize,webkitMaskPosition:destination.webkitMaskPosition};
      const liquidMenu=!reducedMotion.matches&&new URLSearchParams(location.search).get('liquidMenu')!=='0'&&window.SanLiquidGlass?.animateMenuPreview;
      if(liquidMenu){
        exploreMenuMotion.animation=window.SanLiquidGlass.animateMenuPreview({surface:galleryRoot,content:exploreMenuContent,from,to,contentFrom,contentShift,open,duration:menuSettings.menuDuration});
      }else if(!reducedMotion.matches&&typeof galleryRoot.animate==='function'){
        const timing={duration:menuSettings.menuDuration,easing:'cubic-bezier(.22,.85,.25,1)',fill:'both'},started=document.timeline.currentTime;
        exploreMenuMotion.animation=galleryRoot.animate([from,to],timing);
        exploreMenuMotion.contentAnimation=exploreMenuContent.animate([
          {...contentFrom,visibility:'visible',offset:0},
          {opacity:1,offset:.12},
          {opacity:1,offset:.88},
          {transform:open?'translate3d(0,0,0)':`translate3d(0,${contentShift}px,0)`,opacity:open?1:0,visibility:'visible',offset:1}
        ],timing);
        exploreMenuMotion.animation.startTime=exploreMenuMotion.contentAnimation.startTime=started;
        const name=$('#exploreNameStretch');exploreMenuMotion.nameAnimation=name.animate([{transform:getComputedStyle(name).transform},{transform:'scale(.93,1.24)',offset:.35},{transform:'scale(1,1)'}],timing);exploreMenuMotion.nameAnimation.startTime=started;
      }
      clearTimeout(exploreMenuMotion.loopStartTimer);
      if(open&&!reducedMotion.matches)exploreMenuMotion.loopStartTimer=setTimeout(()=>{if(state.menuOpen)startMobileNameLoop(true);},Math.max(0,menuSettings.menuDuration-200));
      const complete=()=>{
        exploreMenuMotion.animation?.cancel();exploreMenuMotion.animation=null;
        exploreMenuMotion.contentAnimation?.cancel();exploreMenuMotion.contentAnimation=null;
        exploreMenuMotion.nameAnimation?.cancel();exploreMenuMotion.nameAnimation=null;$('#exploreNameStretch')?.style.removeProperty('transform');
        if(state.menuOpen)startMobileNameLoop();
        if(!state.menuOpen){restoreExploreContent();exploreMenuMotion.revealObserver?.disconnect();$$('.menu-reveal',exploreMenuContent).forEach(el=>el.classList.remove('is-revealed'));exploreMenuMotion.active=false;body.classList.remove('explore-menu-is-active','explore-menu-is-closing','explore-contact-theme');root.classList.remove('explore-menu-is-active','explore-contact-theme');syncNavigationPresentation();syncGalleryAvailability();}
      };
      if(reducedMotion.matches)complete();else if(liquidMenu){const animation=exploreMenuMotion.animation;animation.finished.then(()=>{if(exploreMenuMotion.animation===animation)complete();});}else exploreMenuMotion.timer=setTimeout(complete,menuSettings.menuDuration+20);
      if(restoreFocus&&!open)focusWithoutScroll(burger);
    }

    function setMobileMenu(open, restoreFocus = false) {
      setFiltersOpen(false);
      if(exploreMenuMotion.openDelay){
        if(open)return;
        clearTimeout(exploreMenuMotion.openDelay);exploreMenuMotion.openDelay=0;body.classList.remove('explore-menu-is-preparing');return;
      }
      if(open&&document.documentElement.clientWidth<=768&&state.view==='projects'&&(state.mode==='free'||state.mode==='grid')&&!exploreMenuMotion.active&&!reducedMotion.matches){
        body.classList.add('explore-menu-is-preparing');
        exploreMenuMotion.openDelay=setTimeout(()=>{exploreMenuMotion.openDelay=0;setExploreMenu(true);body.classList.remove('explore-menu-is-preparing');},160);
        return;
      }
      if((state.view==='projects'&&(state.mode==='free'||state.mode==='grid'))||exploreMenuMotion.active){setExploreMenu(open,restoreFocus);return;}
      state.menuOpen = Boolean(open && !lightbox.open);
      if (mobileNav) {
        mobileNav.classList.toggle('open', state.menuOpen);
        mobileNav.inert = !state.menuOpen;
        mobileNav.setAttribute('aria-hidden', String(!state.menuOpen));
      }
      if (burger) {
        burger.classList.toggle('open', state.menuOpen);
        burger.setAttribute('aria-expanded', String(state.menuOpen));
        burger.setAttribute('aria-label', state.menuOpen ? 'Fechar menu' : 'Abrir menu');
      }
      if (header) header.classList.toggle('is-menu-open', state.menuOpen);
      body.classList.toggle('menu-is-open', state.menuOpen);
      syncGalleryAvailability();
      if (restoreFocus && !state.menuOpen) focusWithoutScroll(burger);
    }

    function cancelPanelClosure(panel) {
      const cancel = panelClosures.get(panel);
      if (cancel) cancel();
    }

    function setPanelVisible(panel, visible) {
      if (!panel) return;
      cancelPanelClosure(panel);
      panel.inert = !visible;
      panel.setAttribute('aria-hidden', String(!visible));
      panel.style.pointerEvents = visible ? '' : 'none';
      if (visible) {
        panel.hidden = false;
        // Flush the hidden state before starting the entrance transition.
        void panel.offsetWidth;
        panel.classList.add('is-open');
        return;
      }
      panel.classList.remove('is-open');
      if (panel.hidden || reducedMotion.matches) {
        panel.hidden = true;
        return;
      }
      let timer;
      const cancel = () => {
        clearTimeout(timer);
        panel.removeEventListener('transitionend', complete);
        panelClosures.delete(panel);
      };
      const complete = (event) => {
        if (event && (event.target !== panel || !['opacity', 'transform'].includes(event.propertyName))) return;
        cancel();
        if (!panel.classList.contains('is-open')) panel.hidden = true;
      };
      panelClosures.set(panel, cancel);
      panel.addEventListener('transitionend', complete);
      timer = setTimeout(complete, 700);
    }

    function applyView(view, { focus = false } = {}) {
      if (!['projects', 'about', 'contact'].includes(view)) view = 'projects';
      if (view !== 'projects') {
        stopSwarm?.();
        completePageIntro();
      }
      setMobileMenu(false);
      if (lightbox.open) closeViewer({ immediate: true, restoreFocus: false, fromHistory: true });
      state.view = view;
      if(view!=='projects')restoreExploreContent();
      body.dataset.view = view;
      syncNavigationPresentation();
      body.classList.toggle('panel-is-open', view !== 'projects');
      setPanelVisible(aboutPanel, view === 'about');
      setPanelVisible(contactPanel, view === 'contact');
      navLinks.forEach((link) => {
        if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      });
      syncGalleryAvailability();
      const panel = view === 'about' ? aboutPanel : view === 'contact' ? contactPanel : null;
      if (view === 'projects' && !visitedProjects) {
        visitedProjects = true;
        if (swarmPreview && intro.complete && !reducedMotion.matches) startGallerySwarm();
      }
      cancelAnimationFrame(panelFocusFrame);
      if (focus) {
        panelFocusFrame = requestAnimationFrame(() => {
          if (view !== state.view) return;
          const target = panel ? ($('[data-panel-focus], h1, h2', panel) || panel) : galleryRoot;
          if (target && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
          focusWithoutScroll(target);
        });
      }
      if (view === 'contact') requestAnimationFrame(resizeMessage);
    }

    const viewFromHash = () => {
      const hash = window.location.hash.toLowerCase();
      return hash === '#eu' ? 'about' : hash === '#contato' ? 'contact' : 'projects';
    };
    const hashForView = view => view === 'about' ? '#eu' : view === 'contact' ? '#contato' : '#projetos';
    const historyRoot = history.state?.sanHistory === 2 && typeof history.state.sanRoot === 'string'
      ? history.state.sanRoot : crypto.randomUUID();
    const historyEntry = (view, project = null) => ({
      ...(history.state || {}), sanHistory: 2, sanRoot: historyRoot, sanView: view, sanProject: project,
    });
    const isHomeEntry = () => history.state?.sanHistory === 2 && history.state.sanRoot === historyRoot &&
      history.state.sanView === 'projects' && !history.state.sanProject;
    let pendingNavigation = null;

    function navigateTo(view, { focus = true } = {}) {
      if (pendingNavigation) {
        pendingNavigation = { view, focus };
        return;
      }
      if (!isHomeEntry() && (view === 'projects' || lightbox.open)) {
        pendingNavigation = { view, focus };
        setMobileMenu(false);
        history.back();
        return;
      }
      if (view !== state.view) {
        // Keep one section above Home; visiting another section replaces that entry.
        history[isHomeEntry() && view !== 'projects' ? 'pushState' : 'replaceState'](
          historyEntry(view), '', hashForView(view));
      }
      applyView(view, { focus });
    }

    navLinks.forEach((link) => link.addEventListener('click', (event) => {
      if (event.button && event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateTo(link.dataset.view);
    }));
    $$('[data-close-panel]').forEach((button) => button.addEventListener('click', () => navigateTo('projects')));
    let lastTrustedInteraction=-Infinity,hapticActivation=0,lastHapticActivation=-1;
    const markHapticInteraction=event=>{if(event.isTrusted){lastTrustedInteraction=performance.now();if(event.type==='pointerdown'||event.type==='keydown')hapticActivation++;}};
    for(const type of ['pointerdown','pointerup','keydown'])document.addEventListener(type,markHapticInteraction,{capture:true,passive:true});
    function hapticFeedback(){const now=performance.now();if(document.documentElement.clientWidth>768||reducedMotion.matches||typeof navigator.vibrate!=='function'||now-lastTrustedInteraction>800||hapticActivation===lastHapticActivation)return;try{navigator.vibrate(12);lastHapticActivation=hapticActivation;}catch{}}
    document.addEventListener('click',event=>{if(!event.isTrusted)return;markHapticInteraction(event);const target=event.target.closest('button,a[href],[role=button],img');if(target&&!target.matches(':disabled,[aria-disabled=true]')&&!target.closest('[inert]'))hapticFeedback();},{capture:true});
    if (burger) burger.addEventListener('click', event => {
      const opening=!state.menuOpen&&!exploreMenuMotion.openDelay;
      setMobileMenu(opening);
    });
    exploreMenuBackdrop?.addEventListener('click',()=>setMobileMenu(false,true));
    if (filterToggle) {
      if(window.SanLiquidGlass)approvedFilter=window.SanLiquidGlass.bindFilter({disclosure:filterDisclosure,toggle:filterToggle,panel:filterOptions,content:filterOptions.firstElementChild,available:()=>state.view==='projects'&&!state.menuOpen&&!lightbox.open&&!exploreMenuMotion.active});
      filterToggle.addEventListener('pointerdown',event=>{if(!approvedFilter||event.button!==0||event.isPrimary===false)return;filterToggle.setPointerCapture(event.pointerId);setFiltersOpen(!state.filtersOpen);});
      filterToggle.addEventListener('click',event=>{if(!approvedFilter||event.detail===0)setFiltersOpen(!state.filtersOpen);});
      filterToggle.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowDown') return;
        event.preventDefault();
        setFiltersOpen(true, { focusActive: true });
      });
    }
    document.addEventListener('click', (event) => {
      if (!state.filtersOpen || filterDisclosure.contains(event.target)) return;
      const restoreFocus = filterOptions.contains(document.activeElement);
      setFiltersOpen(false, { restoreFocus });
    });
    $$('[data-placeholder]').forEach((link) => link.addEventListener('click', (event) => event.preventDefault()));
    const onHistory = () => {
      if (history.state?.sanHistory !== 2 || history.state.sanRoot !== historyRoot) {
        // Old internal entries must not bring a previous Contact page back above Home.
        history.replaceState(historyEntry('projects'), '', hashForView('projects'));
      }
      if (pendingNavigation) {
        const next = pendingNavigation;
        pendingNavigation = null;
        history.replaceState(historyEntry('projects'), '', hashForView('projects'));
        applyView('projects', { focus: next.focus });
        if (next.view !== 'projects') navigateTo(next.view, { focus: next.focus });
        return;
      }
      const view = viewFromHash();
      if (view !== state.view || state.menuOpen) applyView(view);
      const projectId = history.state?.sanProject;
      if (view === 'projects' && typeof projectId === 'string') {
        const item = projects.find(project => String(project.id) === projectId);
        if (item && !item.locked) {
          if (!lightbox.open || lightbox.closing || String(lightbox.item?.id) !== projectId) {
            openViewer(item, null, { fromHistory: true });
          }
          return;
        }
        history.replaceState(historyEntry('projects'), '', hashForView('projects'));
      }
      if (lightbox.open) closeViewer({ fromHistory: true, immediate: view !== 'projects' });
    };
    window.addEventListener('popstate', onHistory);
    window.addEventListener('hashchange', onHistory);

    function updateGalleryHint() {
      const hint = $('#galleryHint');
      if (!hint) return;
      const text = '';
      const label = $('#galleryHintText', hint);
      if (label) {
        if (label.textContent !== text) label.textContent = text;
      } else {
        const textNode = Array.from(hint.childNodes).find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
        if (textNode) textNode.textContent = text;
      }
      hint.classList.add('is-hidden');
    }
    function onGalleryChange(payload = {}) {
      if (payload.interacted) state.interacted = true;
      updateGalleryHint();
    }
    $$('[data-filter]').forEach((button) => button.addEventListener('click', () => {
      const category = button.dataset.filter;
      if (!categoryIds.has(category)) return;
      if (category !== state.category) {
        state.category = category;
        $$('[data-filter]').forEach((other) => other.setAttribute('aria-pressed', String(other.dataset.filter === category)));
        if (gallery) gallery.setCategory(category);
      }
      setFiltersOpen(false, { restoreFocus: true });
    }));

    function resolveGalleryItem(candidate) {
      if (candidate && candidate.item) candidate = candidate.item;
      if (candidate && typeof candidate === 'object' && candidate.src) return candidate;
      return projects.find((item) => String(item.id) === String(candidate)) || null;
    }
    function getCard(item) {
      if (!gallery || !item || typeof gallery.getVisibleCard !== 'function') return null;
      return gallery.getVisibleCard(item.id);
    }
    function cardIsVisible(card) {
      if (!card || !card.rect) return false;
      const rect = card.rect;
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
    }
    function currentOrigin() {
      const origin = lightbox.origin;
      if (origin && origin.image && origin.image.isConnected) {
        const refreshed = { ...origin, rect: origin.image.getBoundingClientRect() };
        if (cardIsVisible(refreshed)) return refreshed;
      }
      return getCard(lightbox.item);
    }
    function restoreSource(animateShade=false) {
      if (lightbox.sourceImage && lightbox.sourceImage.isConnected) {
        const media=lightbox.sourceImage.closest('.gallery-card-media');
        if(animateShade&&media&&!reducedMotion.matches){
          media.classList.add('is-restoring-viewer-shade');
          getComputedStyle(media,'::after').opacity;
          requestAnimationFrame(()=>media.classList.remove('is-restoring-viewer-shade'));
        }
        lightbox.sourceImage.style.visibility = lightbox.sourceVisibility;
      }
      lightbox.sourceImage = null;
      lightbox.sourceVisibility = '';
    }
    function restoreStackCaption(animate=false) {
      stackCaptionMotions.forEach(motion=>motion.cancel());stackCaptionMotions=[];
      if(!stackCaption)return;
      const {element,labels}=stackCaption;stackCaption=null;
      element.classList.remove('is-viewer-covered');
      for(const {label,opacity}of labels){
        label.style.opacity=opacity;
        if(animate&&label.isConnected&&galleryRoot.classList.contains('is-list')&&!reducedMotion.matches){
          const motion=label.animate([{opacity:0,transform:'translateY(8px)'},{opacity:getComputedStyle(label).opacity,transform:'none'}],{duration:480,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'});
          stackCaptionMotions.push(motion);
          motion.finished.then(()=>{motion.cancel();stackCaptionMotions=stackCaptionMotions.filter(item=>item!==motion);}).catch(()=>{});
        }
      }
    }
    function concealSource(card) {
      restoreSource();
      if (card && card.image) {
        lightbox.sourceImage = card.image;
        lightbox.sourceVisibility = card.image.style.visibility;
        card.image.style.visibility = 'hidden';
      }
    }
    function imageDimensions(item = lightbox.item) {
      const image = imageForViewport(item);
      const width = Number(image.width) || viewerImage.naturalWidth || 1080;
      const height = Number(image.height) || viewerImage.naturalHeight || 1340;
      return { width, height };
    }
    function syncViewerMetadata() {
      if (!viewerInfo || !viewerProject || !viewerStage) return;
      viewerStage.after(viewerInfo);
      syncViewerMetadataScroll();
    }
    function syncViewerMetadataScroll(){viewer.style.setProperty('--viewer-metadata-scroll',(isMobileViewer()?-viewerStage.scrollTop:0)+'px');}
    viewerStage.addEventListener('scroll',syncViewerMetadataScroll,{passive:true});
    function isMobileViewer() {
      return document.documentElement.clientWidth <= 768;
    }
    function resetDescriptionReveal(){
      resetLocalImageDetails();
      clearTimeout(descriptionMotion.timer);descriptionMotion.resolve?.(false);descriptionMotion.resolve=null;descriptionMotion.source=null;
      descriptionMotion.animation?.cancel();descriptionMotion.animation=null;
      viewerStage.style.transition='none';
      viewer.classList.remove('is-description-view','is-description-active');
      if(descriptionMotion.floatingMetadata){descriptionMotion.floatingMetadata=false;syncViewerMetadata();}
      void viewerStage.offsetWidth;viewerStage.style.transition='';
    }
    function syncViewerDescriptionMode(){
      const mobile=isMobileViewer(),changed=!viewer.classList.contains('has-description-reveal')||viewer.classList.contains('has-mobile-description')!==mobile;
      if(changed){
        resetDescriptionReveal();lightbox.descriptionOpen=false;
        viewerDescriptionDisclosure.classList.remove('is-open');viewerDescriptionPanel.classList.remove('is-open');
        viewerDescriptionPanel.hidden=true;viewerDescriptionPanel.inert=true;viewerDescriptionPanel.setAttribute('aria-hidden','true');
        viewerDescriptionToggle.setAttribute('aria-expanded','false');viewerDescriptionToggle.setAttribute('aria-label','Abrir descrição do projeto');
        viewer.removeAttribute('aria-describedby');
        for(const key of ['left','right','top','maxHeight'])viewerDescriptionPanel.style[key]='';
      }
      viewer.classList.add('has-description-reveal');viewer.classList.toggle('has-mobile-description',mobile);
      if(viewerDescriptionPanel.parentElement!==viewer)viewer.append(viewerDescriptionPanel);
    }
    function layoutDescriptionReveal(){
      const width=document.documentElement.clientWidth,height=innerHeight,mobile=isMobileViewer();
      const matrix=new DOMMatrix(getComputedStyle(viewerStage).transform),scale=matrix.a||1,center=width/2;
      const normalRect=image=>{const r=image.getBoundingClientRect();return {left:center+(r.left-center-matrix.e)/scale,top:(r.top-matrix.f)/scale,width:r.width/scale,height:r.height/scale};};
      if(!descriptionMotion.source?.isConnected){
        let area=0;
        for(const image of viewerStage.querySelectorAll('.viewer-image,.viewer-project-photo img')){
          const r=normalRect(image),visible=Math.max(0,Math.min(width,r.left+r.width)-Math.max(0,r.left))*Math.max(0,Math.min(height,r.top+r.height)-Math.max(0,r.top));
          if(visible>area){area=visible;descriptionMotion.source=image;}
        }
      }
      const raw=normalRect(descriptionMotion.source||viewerImage),left=Math.max(0,raw.left),top=Math.max(0,raw.top);
      const visibleWidth=Math.max(1,Math.min(width,raw.left+raw.width)-left),visibleHeight=Math.max(1,Math.min(height,raw.top+raw.height)-top);
      const safeTop=Math.max(viewerClose.getBoundingClientRect().bottom,viewerInfo.getBoundingClientRect().bottom)+(mobile?18:28);
      const maxHeight=Math.max(72,Math.min(height*(mobile?.36:.46),height-safeTop-(mobile?190:240)));
      const targetScale=Math.min(.78,maxHeight/visibleHeight,(width-(mobile?48:80))/visibleWidth);
      const targetLeft=(width-visibleWidth*targetScale)/2,shiftX=targetLeft-(center+(left-center)*targetScale),shiftY=safeTop-top*targetScale;
      const textTop=safeTop+visibleHeight*targetScale+(mobile?24:32),buttonTop=viewerDescriptionToggle.getBoundingClientRect().top;
      viewer.style.setProperty('--description-scale',String(targetScale));
      viewer.style.setProperty('--description-shift-x',shiftX+'px');viewer.style.setProperty('--description-shift-y',shiftY+'px');
      viewer.style.setProperty('--description-clip',`inset(${top}px ${Math.max(0,width-left-visibleWidth)}px ${Math.max(0,height-top-visibleHeight)}px ${left}px round ${24/targetScale}px)`);
      viewer.style.setProperty('--description-text-top',textTop+'px');
      viewer.style.setProperty('--description-text-height',Math.max(60,buttonTop-textTop-24)+'px');
    }
    function layoutViewerDescription() {
      if (!viewerDescriptionPanel || !lightbox.descriptionOpen) return;
      for(const key of ['left','right','top','maxHeight'])viewerDescriptionPanel.style[key]='';
      layoutDescriptionReveal();
    }
    function fittedRect() {
      syncViewerMetadata();
      syncViewerDescriptionMode();
      const { width, height } = imageDimensions();
      const viewportWidth = document.documentElement.clientWidth;
      const stacked = viewportWidth <= 768;
      const margin = stacked ? 24 : Math.min(96, Math.max(40, viewportWidth * .04));
      const gap = stacked ? 24 : Math.min(80, Math.max(48, viewportWidth * .035));
      const infoWidth = stacked ? viewportWidth-margin*2 : Math.max(100,viewerClose.getBoundingClientRect().left-margin-32);
      viewer.style.setProperty('--viewer-info-left', `${margin}px`);
      viewer.style.setProperty('--viewer-info-width', `${infoWidth}px`);
      const topInset = Math.max(margin, viewerClose.getBoundingClientRect().bottom + 24);
      viewer.style.setProperty('--viewer-info-top', '0px');
      // Keep the cover frame based on the original title metrics.
      viewer.classList.remove('has-large-title');
      if(body.classList.contains('is-local-explore-type')&&viewerInfo){viewerInfo.style.setProperty('--viewer-metadata-fit','1');const natural=Math.max(0,...[...viewerInfo.children].map(node=>node.getBoundingClientRect().width));viewerInfo.style.setProperty('--viewer-metadata-fit',String(Math.min(1,infoWidth/Math.max(1,natural))));}
      const infoHeight = viewerInfo ? viewerInfo.getBoundingClientRect().height : 0;
      viewer.classList.toggle('has-large-title', stacked);
      const finalInfoHeight=viewerInfo?.getBoundingClientRect().height||infoHeight,closeRect=viewerClose.getBoundingClientRect();
      const infoTop=stacked?topInset:Math.max(12,body.classList.contains('is-local-explore-type')?closeRect.top:closeRect.top+closeRect.height/2-finalInfoHeight/2);
      viewer.style.setProperty('--viewer-info-top',`${infoTop}px`);
      const imageTopLimit = Math.max(topInset,infoTop+finalInfoHeight+(stacked?gap:24));
      const controlsTop = viewerBottom ? viewerBottom.getBoundingClientRect().top : innerHeight - margin - 36;
      const verticalGap = stacked ? 28 : 24;
      const bottomInset = Math.max(margin, innerHeight - controlsTop + verticalGap);
      const availableWidth = Math.max(1, viewportWidth - 2 * margin);
      const compactDesktop = !stacked && viewportWidth <= 1600;
      const largeDesktop = !stacked && viewportWidth >= 1920;
      const projectWidth = availableWidth * (largeDesktop ? .6875 : compactDesktop ? .8 : 1);
      // One source pixel should never be stretched across multiple screen pixels.
      const nativeScale = 1 / (window.devicePixelRatio || 1);
      lightbox.layoutWidth = viewportWidth;
      lightbox.layoutPixelRatio = window.devicePixelRatio || 1;
      viewer.style.setProperty('--viewer-project-width', `${projectWidth}px`);
      viewer.style.setProperty('--viewer-project-bottom', `${bottomInset + 24}px`);
      viewer.style.setProperty('--viewer-native-scale', nativeScale);
      // Fit the cover inside a stable frame with space for the viewer chrome.
      const frameTop = stacked ? imageTopLimit : Math.max(imageTopLimit, bottomInset);
      const availableHeight = Math.max(1, innerHeight - frameTop - bottomInset);
      // No desktop, a capa compartilha a mesma largura das imagens seguintes;
      // ela não deve encolher para caber na altura da janela do notebook.
      const scale = stacked
        ? Math.min(availableWidth / width, availableHeight / height, nativeScale)
        : Math.min(projectWidth / width, nativeScale);
      const fittedWidth = width * scale;
      const fittedHeight = height * scale;
      const left = (viewportWidth - fittedWidth) / 2;
      const top = stacked ? frameTop : frameTop + (availableHeight - fittedHeight) / 2;
      const imageGap = stacked ? 28 : Math.min(24, Math.max(16, innerHeight * .02));
      const nextImage = lightbox.item?.images?.[0] ? imageForViewport(lightbox.item.images[0]) : null;
      let previewHeight = Math.min(156, Math.max(104, innerHeight * .16));
      if (nextImage) {
        const nextWidth = Number(nextImage.width) || 1080;
        const nextHeight = Number(nextImage.height) || 1340;
        const nextScale = Math.min(availableWidth / nextWidth, nativeScale);
        previewHeight = Math.min(previewHeight, nextHeight * nextScale * .4);
      }
      const imagesStart = top + fittedHeight + imageGap;
      viewer.style.setProperty('--viewer-extra-top', `${stacked ? imagesStart : Math.max(imagesStart, innerHeight - previewHeight)}px`);
      const anchor = top + fittedHeight / 2;
      viewer.style.setProperty('--viewer-description-anchor', `${anchor}px`);
      layoutViewerDescription();
      return { left, top, width: fittedWidth, height: fittedHeight };
    }
    function frameStyles(rect, radius = 12) {
      return { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, borderRadius: `${radius}px` };
    }
    function mobileOpeningFrame(source, destination, radius) {
      // Scale the full image uniformly and reveal what the gallery card cropped.
      const scale = Math.max(source.width / destination.width, source.height / destination.height);
      const x = source.left + source.width / 2 - (destination.left + destination.width / 2);
      const y = source.top + source.height / 2 - (destination.top + destination.height / 2);
      const insetX = Math.max(0, (destination.width - source.width / scale) / 2);
      const insetY = Math.max(0, (destination.height - source.height / scale) / 2);
      return {
        transform: `translate(${x}px, ${y}px) scale(${scale})`,
        clipPath: `inset(${insetY}px ${insetX}px round ${radius / scale}px)`
      };
    }
    function cancelImageAnimation() {
      if (lightbox.animation) lightbox.animation.cancel();
      lightbox.animation = null;
    }
    function resetStage({ preserveScroll = false } = {}) {
      if (!viewerStage || !viewerImage) return;
      if (!preserveScroll) {
        viewerStage.scrollTop = 0;
        viewerStage.scrollLeft = 0;
      }
      syncViewerMetadataScroll();
      Object.assign(viewerImage.style, { position: 'absolute', display: 'block', margin: '0', maxWidth: 'none', maxHeight: 'none', objectFit: 'cover', pointerEvents: 'auto', opacity: '1', filter: 'brightness(1)', clipPath: 'none' });
    }
    function animateImage(from, to, duration = viewerTiming.open, easing = viewerMotion) {
      cancelImageAnimation();
      Object.assign(viewerImage.style, to);
      if (reducedMotion.matches || typeof viewerImage.animate !== 'function') return Promise.resolve();
      const animation = viewerImage.animate([from, to], { duration, easing, fill: 'both' });
      lightbox.animation = animation;
      return animation.finished.catch(() => {}).then(() => {
        if (lightbox.animation === animation) {
          lightbox.animation = null;
          animation.cancel();
        }
      });
    }

    const localImageDetailsEnabled=Boolean(window.SanLiquidGlass?.animateImageDetails&&new URLSearchParams(location.search).get('viewerDetails')!=='0');
    body.classList.toggle('is-local-explore-type',localImageDetailsEnabled);
    if(localImageDetailsEnabled)window.SanLiquidGlass.bindViewerButtons?.([viewerDescriptionToggle,$('#viewerClose'),$('#viewerZoomButton'),previousProjectButton,nextProjectButton]);
    let localImageDetails=null;
    function resetLocalImageDetails(){const details=localImageDetails;if(!details)return;details.animation?.cancel();for(const {node,style,inert}of details.saved){if(style===null)node.removeAttribute('style');else node.setAttribute('style',style);node.inert=inert;}details.scrollContainer.remove();viewer.classList.remove('is-local-image-details','is-description-active');localImageDetails=null;viewerDescriptionDisclosure.classList.remove('is-open');viewer.removeAttribute('aria-describedby');syncViewerNavigation();}
    function setLocalImageDetailsOpen(open,{restoreFocus=false}={}){open=Boolean(open&&lightbox.open&&!lightbox.closing&&!viewerDescriptionDisclosure.hidden);if(!open&&!localImageDetails)return Promise.resolve(true);if(localImageDetails&&lightbox.descriptionOpen===open)return localImageDetails.promise;lightbox.descriptionOpen=open;syncViewerNavigation();viewerDescriptionToggle.setAttribute('aria-expanded',String(open));viewerDescriptionDisclosure.classList.toggle('is-open',open);viewerDescriptionToggle.setAttribute('aria-label',open?'Recolher descrição do projeto':'Ler descrição do projeto');window.SanLiquidGlass.animateDescriptionToggle?.(viewerDescriptionToggle,open);
      if(open&&!localImageDetails){layoutDescriptionReveal();const source=descriptionMotion.source||viewerImage,r=source.getBoundingClientRect(),mobile=isMobileViewer(),margin=0,previewHeight=Math.min(mobile?300:390,Math.max(mobile?190:240,innerHeight*(mobile?.33:.4))),surface=document.createElement('div'),image=source.cloneNode(true),background=document.createElement('div'),text=document.createElement('div'),hit=document.createElement('button');surface.className='local-image-details-surface';image.removeAttribute('id');image.removeAttribute('style');image.className='';image.draggable=false;image.alt=source.alt;surface.append(image);background.className='local-image-details-background';background.style.background=menuSettings.imageDetailsBackground||'#1c1c1c';text.className='local-image-details-text';text.setAttribute('role','region');text.setAttribute('aria-label','Detalhes do projeto');text.tabIndex=0;const category=document.createElement('p'),title=document.createElement('h2'),copy=document.createElement('p');category.className='local-image-details-category';category.textContent=lightbox.item.categoryLabel||'';title.textContent=lightbox.item.title||'';copy.className='local-image-details-copy';copy.id='localImageDetailsDescription';copy.textContent=lightbox.item.alt||'';text.append(category,title,copy);Object.assign(text.style,{top:margin+previewHeight+32+'px',maxHeight:Math.max(120,innerHeight-margin-previewHeight-64)+'px'});hit.type='button';hit.className='local-image-details-return';hit.setAttribute('aria-label','Voltar à imagem');hit.title='Voltar à imagem';hit.addEventListener('click',()=>setLocalImageDetailsOpen(false,{restoreFocus:true}));const chrome=[viewerInfo,viewerBottom,viewer.querySelector('.viewer-zoom-button')].filter(Boolean),saved=[source,viewerStage,...chrome,...viewerInfo.children].map(node=>({node,style:node.getAttribute('style'),inert:node.inert}));localImageDetails={surface,background,text,hit,chrome,saved,stage:viewerStage,sourceElement:source,source:{left:r.left,top:r.top,width:r.width,height:r.height,radius:parseFloat(getComputedStyle(source).borderRadius)||0},destination:{left:margin,top:margin,width:document.documentElement.clientWidth-margin*2,height:previewHeight},animation:null,promise:null};const scrollContainer=document.createElement('div'),page=document.createElement('div');scrollContainer.className='local-image-details-scroll';scrollContainer.setAttribute('role','region');scrollContainer.setAttribute('aria-label','Projeto e descrição');page.className='local-image-details-page';page.style.paddingTop=previewHeight+32+'px';page.append(background,text,surface,hit);scrollContainer.append(page);localImageDetails.scrollContainer=scrollContainer;localImageDetails.page=page;text.style.top='auto';text.style.maxHeight='none';viewer.append(scrollContainer);viewer.classList.add('is-local-image-details','is-description-active');source.style.visibility='hidden';viewerStage.inert=true;chrome.forEach(node=>node.inert=true);viewer.setAttribute('aria-describedby',copy.id);focusWithoutScroll(hit);}
      const details=localImageDetails;details.animation?.cancel();details.animation=window.SanLiquidGlass.animateImageDetails(details,open);const animation=details.animation;details.promise=animation.finished.then(()=>{if(localImageDetails!==details||details.animation!==animation)return false;if(!open){resetLocalImageDetails();descriptionMotion.source=null;if(restoreFocus)focusWithoutScroll(viewerDescriptionToggle);}return true;});return details.promise;
    }

    function setViewerDescriptionOpen(open, { restoreFocus = false } = {}) {
      if(localImageDetailsEnabled)return setLocalImageDetailsOpen(open,{restoreFocus});
      if (!viewerDescriptionDisclosure || !viewerDescriptionToggle || !viewerDescriptionPanel) return;
      const wasOpen=lightbox.descriptionOpen;
      lightbox.descriptionOpen = Boolean(open && lightbox.open && !lightbox.closing && !viewerDescriptionDisclosure.hidden);
      viewerDescriptionDisclosure.classList.toggle('is-open', lightbox.descriptionOpen);
      viewerDescriptionToggle.setAttribute('aria-expanded', String(lightbox.descriptionOpen));
      viewerDescriptionToggle.setAttribute('aria-label', lightbox.descriptionOpen ? 'Fechar descrição do projeto' : 'Abrir descrição do projeto');
      viewerDescriptionPanel.inert = !lightbox.descriptionOpen;
      viewerDescriptionPanel.setAttribute('aria-hidden', String(!lightbox.descriptionOpen));
      const alreadyActive=viewer.classList.contains('is-description-active');
      if(!lightbox.descriptionOpen&&!alreadyActive){viewerDescriptionPanel.hidden=true;return Promise.resolve(true);}
      if(wasOpen===lightbox.descriptionOpen&&viewer.classList.contains('is-description-active'))return descriptionMotion.promise;
      clearTimeout(descriptionMotion.timer);descriptionMotion.resolve?.(false);descriptionMotion.resolve=null;
      const currentStyle=getComputedStyle(viewerStage),from={transform:currentStyle.transform,clipPath:currentStyle.clipPath};
      descriptionMotion.animation?.cancel();descriptionMotion.animation=null;
      if(lightbox.descriptionOpen){
        viewerZoom.reset();
        if(isMobileViewer()&&viewerInfo.parentElement===viewerProject){viewerStage.after(viewerInfo);descriptionMotion.floatingMetadata=true;}
        if(descriptionMotion.closingViewer&&descriptionMotion.closingFromHistory&&!history.state?.sanProject){const entry=historyEntry('projects');history.pushState({...entry,sanProject:String(lightbox.item.id)},'',location.href);}
        viewerDescriptionPanel.hidden=false;viewer.classList.add('is-description-active');
        // Reversals keep their original destination and the currently painted frame.
        if(!alreadyActive){layoutDescriptionReveal();void viewerStage.offsetWidth;void viewerDescriptionPanel.offsetWidth;}
      }
      viewer.classList.toggle('is-description-view',lightbox.descriptionOpen);syncViewerNavigation();
      const targetStyle=getComputedStyle(viewerStage),to={transform:targetStyle.transform,clipPath:targetStyle.clipPath};
      const descriptionDuration=lightbox.descriptionOpen?760:840;
      if(!reducedMotion.matches&&typeof viewerStage.animate==='function'){
        descriptionMotion.animation=viewerStage.animate([from,to],{duration:descriptionDuration,easing:lightbox.descriptionOpen?'cubic-bezier(.22,.85,.25,1)':'cubic-bezier(.22,1,.36,1)',fill:'both'});
      }
      viewerDescriptionPanel.classList.toggle('is-open',lightbox.descriptionOpen);viewerDescriptionPanel.tabIndex=lightbox.descriptionOpen?0:-1;
      if(lightbox.descriptionOpen)viewer.setAttribute('aria-describedby','viewerDescription');else viewer.removeAttribute('aria-describedby');
      if(restoreFocus&&!lightbox.descriptionOpen)focusWithoutScroll(viewerDescriptionToggle);
      if(!viewer.classList.contains('is-description-active')){viewerDescriptionPanel.hidden=true;return Promise.resolve(true);}
      descriptionMotion.promise=new Promise(resolve=>{
        descriptionMotion.resolve=resolve;
        const finish=()=>{descriptionMotion.resolve=null;descriptionMotion.animation?.cancel();descriptionMotion.animation=null;if(!lightbox.descriptionOpen){viewerDescriptionPanel.hidden=true;viewer.classList.remove('is-description-active');descriptionMotion.source=null;if(descriptionMotion.floatingMetadata){descriptionMotion.floatingMetadata=false;syncViewerMetadata();}}syncViewerNavigation();resolve(true);};
        if(reducedMotion.matches)finish();else descriptionMotion.timer=setTimeout(finish,descriptionDuration+20);
      });
      return descriptionMotion.promise;
    }

    function updateViewerLabels() {
      const item = lightbox.item;
      if (viewerTitle) viewerTitle.textContent = item.title || 'Projeto SAN';
      if (viewerCategory) viewerCategory.textContent = item.categoryLabel || '';
      if (viewerDescription) {
        const hadDescriptionFocus = viewerDescriptionDisclosure && (viewerDescriptionDisclosure.contains(document.activeElement) || viewerDescriptionPanel.contains(document.activeElement));
        setViewerDescriptionOpen(false);
        const description = typeof item.alt === 'string' ? item.alt.trim() : '';
        viewerDescription.textContent = description;
        if (viewerDescriptionDisclosure) viewerDescriptionDisclosure.hidden = !description;
        if (viewerDescriptionPanel) viewerDescriptionPanel.scrollTop = 0;
        if (hadDescriptionFocus) focusWithoutScroll(description ? viewerDescriptionToggle : viewerClose);
      }
    }
    function renderProjectImages(item) {
      if (!viewerProjectImages) return;
      const images = Array.isArray(item.images) ? item.images : [];
      const fragment = document.createDocumentFragment();
      images.forEach((image, index) => {
        if (!image || !image.src) return;
        const source = imageForViewport(image);
        const figure = document.createElement('figure');
        figure.className = 'viewer-project-photo';
        const photo = document.createElement('img');
        photo.src = source.src;
        photo.alt = source.alt || `${item.title || 'Projeto'} — imagem ${index + 2}`;
        photo.width = source.width || 1080;
        photo.height = source.height || 1340;
        photo.style.maxWidth = `calc(${photo.width}px * var(--viewer-native-scale, 1))`;
        photo.style.marginInline = 'auto';
        photo.loading = 'eager';
        photo.decoding = 'async';
        photo.draggable = false;
        const error = document.createElement('p');
        error.className = 'viewer-photo-error';
        error.textContent = 'Não foi possível carregar esta imagem.';
        photo.addEventListener('error', () => figure.classList.add('is-broken'), { once: true });
        figure.append(photo, error);
        fragment.append(figure);
      });
      const hasImages = fragment.childElementCount > 0;
      viewerProjectImages.replaceChildren(fragment);
      viewerProjectImages.hidden = !hasImages;
      viewer.classList.toggle('has-project-images', hasImages);
    }
    function revealNavigatedProjectPhotos(token){
      if(reducedMotion.matches)return;
      const photos=[...viewerProjectImages.querySelectorAll('.viewer-project-photo img')];
      photos.forEach(image=>{image.style.opacity='0';});
      let previousEntry=Promise.resolve();
      photos.forEach((image,index)=>{
        const decoded=image.decode().catch(()=>{});
        previousEntry=previousEntry.then(async()=>{
        if(index)await new Promise(resolve=>setTimeout(resolve,280));
        await decoded;
        if(token!==lightbox.token||!lightbox.open||lightbox.closing||!image.isConnected)return;
        if(reducedMotion.matches){image.style.removeProperty('opacity');return;}
        const animation=image.animate([{opacity:0,transform:'translateY(24px)'},{opacity:1,transform:'none'}],{duration:460,easing:'cubic-bezier(.22,1,.36,1)',fill:'both'});
        const clean=()=>{image.style.removeProperty('opacity');animation.cancel();};
        image.projectEntryMotion={finished:animation.finished.catch(()=>{}),cancel:clean};
        image.projectEntryMotion.finished.then(clean);
        });
      });
    }
    async function animateProjectPhotosIn(token){
      if(!isMobileViewer()||reducedMotion.matches||token!==lightbox.token||!lightbox.open||lightbox.closing)return;
      const photos=[...viewerProjectImages.querySelectorAll('.viewer-project-photo img')],photo=photos[0];if(!photo)return;
      const current=()=>token===lightbox.token&&lightbox.open&&!lightbox.closing&&photo.isConnected;
      // Load together, but launch the same spring in order with overlapping entries.
      const decoded=photos.map(image=>image.decode().catch(()=>{}));
      for(let index=0;index<photos.length;index++){
        if(index)await new Promise(resolve=>setTimeout(resolve,280));
        await decoded[index];if(!current())return;
        const image=photos[index];
        if(!isMobileViewer()||reducedMotion.matches){image.style.removeProperty('opacity');continue;}
        if(window.SanLiquidGlass?.animateProjectPhotoEntry)
          image.projectEntryMotion=window.SanLiquidGlass.animateProjectPhotoEntry(image,menuSettings.menuDuration);
        else image.style.removeProperty('opacity');
      }
    }
    function setViewerImage(item) {
      const source = imageForViewport(item);
      viewerImage.alt = source.alt || item.title || 'Projeto de Rafael San';
      viewerImage.src = source.src;
      viewerImage.width = source.width || 1080;
      viewerImage.height = source.height || 1340;
      viewerImage.draggable = false;
      lightbox.item = item;
      lightbox.mobile = window.SanResponsiveImage.isMobile();
      renderProjectImages(item);
      resetStage();
      updateViewerLabels();syncViewerNavigation();warmViewerProjects();
    }

    function openViewer(candidate, origin, { fromHistory = false } = {}) {
      const item = resolveGalleryItem(candidate);
      if (!item || item.locked === true || !viewer || !viewerImage || state.view !== 'projects' || state.menuOpen) return;
      if (lightbox.open && !lightbox.closing && String(lightbox.item?.id) === String(item.id)) return;
      cancelViewerNavigation();
      if(!fromHistory)hapticFeedback();
      viewerZoom.reset();
      if (!fromHistory) {
        const baseState = historyEntry('projects');
        history.replaceState(baseState, '', location.href);
        history.pushState({ ...baseState, sanProject: String(item.id) }, '', location.href);
      }
      ++lightbox.token;
      const token = lightbox.token;
      cancelImageAnimation();
      resetDescriptionReveal();
      viewer.classList.remove('is-closing', 'is-open', 'is-viewer-dismiss-requested');
      viewer.classList.toggle('is-stack-viewer',galleryRoot.classList.contains('is-list'));
      restoreSource();
      restoreStackCaption();
      lightbox.returnFocus = document.activeElement;
      lightbox.open = true;
      lightbox.closing = false;
      lightbox.historyClosing = false;
      lightbox.origin = origin && origin.rect ? origin : getCard(item);
      setMobileMenu(false);
      viewer.hidden = false;
      viewer.inert = false;
      viewer.setAttribute('aria-hidden', 'false');
      body.classList.add('lightbox-is-open');
      setViewerImage(item);
      const mobileViewer = isMobileViewer();
      if(mobileViewer&&!reducedMotion.matches){viewerProjectImages.querySelectorAll('.viewer-project-photo img').forEach(photo=>{photo.style.opacity='0';});}
      const duration = mobileViewer ? viewerTiming.mobileOpen : viewerTiming.open;
      const easing = mobileViewer ? mobileViewerOpenMotion : viewerMotion;
      viewer.style.setProperty('--viewer-cover-duration', `${duration}ms`);
      const fitted = fittedRect();
      const destination = { ...frameStyles(fitted), opacity: '1', transform: 'none', filter: 'brightness(1)' };
      const card = lightbox.origin;
      let from = { ...destination, opacity: '0', transform: 'scale(.97)' };
      if (cardIsVisible(card)) {
        const radius = card.radius ?? 24;
        const filter = card.filter??getComputedStyle(card.image).filter;
        if (mobileViewer) {
          destination.clipPath = 'inset(0px round 12px)';
          from = { ...destination, ...mobileOpeningFrame(card.rect, fitted, radius), filter };
        } else {
          from = { ...destination, ...frameStyles(card.rect, radius), filter };
        }
      }
      concealSource(card);
      if(galleryRoot.classList.contains('is-list')){
        const caption=card?.button.querySelector('.gallery-card-caption');
        if(caption){
          const labels=[...caption.querySelectorAll('.card-title,.card-category')].map(label=>({label,opacity:label.style.opacity}));
          stackCaption={element:caption,labels};caption.classList.add('is-viewer-covered');
          for(const {label}of labels){
            const opacity=getComputedStyle(label).opacity;label.style.opacity='0';
            if(!reducedMotion.matches)stackCaptionMotions.push(label.animate([{opacity},{opacity:0}],{duration:220,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'}));
          }
        }
      }
      syncGalleryAvailability();
      void viewer.offsetWidth;
      viewer.classList.add('is-open');
      viewerMetadataMotion?.cancel();viewerMetadataMotion=null;
      if(galleryRoot.classList.contains('is-list')&&!reducedMotion.matches)viewerMetadataMotion=viewerInfo.animate([{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}],{duration:620,delay:100,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'});
      const opening = animateImage(from, destination, duration, easing);
      syncViewerNavigation();
      opening.then(()=>{if(token===lightbox.token&&lightbox.open&&!lightbox.closing){animateProjectPhotosIn(token);syncViewerNavigation();showViewerSwipeHint();}});
      requestAnimationFrame(() => {
        if (lightbox.open && !lightbox.closing && token === lightbox.token) focusWithoutScroll(viewerClose);
      });
      // Cached images have dimensions immediately; an uncached image can refine the fit once decoded.
      const displayedImage = imageForViewport(item);
      if (!displayedImage.width || !displayedImage.height) {
        const refineFit = () => {
          if (token !== lightbox.token || !lightbox.open || lightbox.closing) return;
          const rect = viewerImage.getBoundingClientRect();
          animateImage(frameStyles(rect), frameStyles(fittedRect()), 300);
        };
        const onLoad = () => mobileViewer ? opening.then(refineFit) : refineFit();
        if (viewerImage.complete && viewerImage.naturalWidth) onLoad();
        else viewerImage.addEventListener('load', onLoad, { once: true });
      }
    }

    function finishViewerClose(restoreFocus,animateCaption=true) {
      cancelViewerNavigation();
      viewerZoom.reset();
      resetDescriptionReveal();
      setViewerDescriptionOpen(false);
      cancelImageAnimation();
      restoreSource(animateCaption);
      restoreStackCaption(animateCaption&&state.view==='projects');
      viewer.hidden = true;
      viewerMetadataMotion?.cancel();viewerMetadataMotion=null;
      viewer.inert = true;
      viewer.classList.remove('is-open', 'is-closing');
      viewer.setAttribute('aria-hidden', 'true');
      lightbox.open = false;syncViewerNavigation();clearViewerProjectPreloads();
      lightbox.closing = false;
      lightbox.historyClosing = false;
      body.classList.remove('lightbox-is-open');
      resetStage();
      syncGalleryAvailability();
      if (restoreFocus) {
        const card = currentOrigin();
        const target = card && card.button || lightbox.returnFocus;
        if (target && target.isConnected && !target.closest('[hidden], [inert]')) focusWithoutScroll(target);
        else focusWithoutScroll(galleryRoot);
      }
    }
    function closeViewer({ immediate = false, restoreFocus = true, fromHistory = false } = {}) {
      if (!lightbox.open || !viewer) return;
      cancelViewerNavigation();
      viewer.classList.toggle('is-viewer-dismiss-requested',!immediate);syncViewerNavigation();
      if(!fromHistory&&!immediate)hapticFeedback();
      if(!immediate&&viewer.classList.contains('is-description-active')){
        if(descriptionMotion.closingViewer)return;
        descriptionMotion.closingViewer=true;
        descriptionMotion.closingFromHistory=fromHistory;
        Promise.resolve(setViewerDescriptionOpen(false)).then(finished=>{
          descriptionMotion.closingViewer=false;
          if(finished!==false&&lightbox.open&&!lightbox.descriptionOpen)closeViewer({restoreFocus,fromHistory});
        });
        return;
      }
      viewerZoom.reset(!immediate);
      if (lightbox.closing) {
        if (immediate) { ++lightbox.token; finishViewerClose(restoreFocus,false); }
        return;
      }
      if (!fromHistory && history.state?.sanProject === String(lightbox.item?.id)) {
        if (!lightbox.historyClosing) {
          lightbox.historyClosing = true;
          history.back();
        }
        return;
      }
      lightbox.historyClosing = false;
      setViewerDescriptionOpen(false);
      if(viewerMetadataMotion){
        const current=getComputedStyle(viewerInfo),opacity=current.opacity,transform=current.transform;
        viewerMetadataMotion.cancel();viewerMetadataMotion=reducedMotion.matches?null:viewerInfo.animate([{opacity,transform},{opacity:0,transform:'translateY(-4px)'}],{duration:300,easing:'cubic-bezier(.22,1,.36,1)',fill:'forwards'});
      }
      const token = ++lightbox.token;
      lightbox.closing = true;
      const current = viewerImage.getBoundingClientRect();
      const currentFilter = getComputedStyle(viewerImage).filter;
      const currentRadius = parseFloat(getComputedStyle(viewerImage).borderTopLeftRadius);
      cancelImageAnimation();
      if (immediate || reducedMotion.matches) {
        finishViewerClose(restoreFocus,false);
        return;
      }
      syncGalleryAvailability();
      viewer.classList.add('is-closing');
      // Hold the cover in place while the extra images leave first.
      const scrollTop = viewerStage.scrollTop;
      Object.assign(viewerImage.style, frameStyles({ left: current.left, top: current.top + scrollTop, width: current.width, height: current.height }, currentRadius), { opacity: '1', transform: 'none', filter: currentFilter, clipPath: 'none' });
      const returnToGallery = () => {
        if (token !== lightbox.token || !lightbox.closing) return;
        if (scrollTop > 1) {
          // Fade in place instead of jumping back to the cover at the top of the album.
          const sourceImage = lightbox.sourceImage;
          restoreSource(true);
          if (isMobileViewer() && sourceImage?.isConnected) {
            sourceImage.animate([{ filter: currentFilter }, { filter: getComputedStyle(sourceImage).filter }], {
              duration: viewerTiming.close,
              easing: viewerMotion
            });
          }
          const animation = viewer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: viewerTiming.close, easing: viewerMotion, fill: 'both' });
          lightbox.animation = animation;
          animation.finished.catch(() => {}).then(() => {
            if (token === lightbox.token && lightbox.closing) finishViewerClose(restoreFocus);
          });
          return;
        }
        viewer.classList.remove('is-open');
        resetStage();
        const card = currentOrigin();
        const target = cardIsVisible(card) ? { ...frameStyles(card.rect, card.radius ?? 24), filter: getComputedStyle(card.image).filter, opacity: '1', transform: 'none' } : { ...frameStyles(current), filter: currentFilter, opacity: '0', transform: 'scale(.97)' };
        concealSource(card);
        animateImage({ ...frameStyles(current, currentRadius), filter: currentFilter, opacity: '1', transform: 'none' }, target, viewerTiming.close).then(() => {
          if (token === lightbox.token && lightbox.closing) finishViewerClose(restoreFocus);
        });
      };
      if (viewerProjectImages && !viewerProjectImages.hidden) setTimeout(returnToGallery, viewerTiming.detailsOut);
      else returnToGallery();
    }
    if (viewerDescriptionToggle) viewerDescriptionToggle.addEventListener('click', () => setViewerDescriptionOpen(!lightbox.descriptionOpen));
    if (viewerImage) viewerImage.addEventListener('click', () => {
      if (lightbox.descriptionOpen) setViewerDescriptionOpen(false, { restoreFocus: true });
      else viewerZoom.openImage(viewerImage);
    });
    if (viewerClose) viewerClose.addEventListener('click', () => {if(viewerZoom.active)viewerZoom.reset(true);else closeViewer();});
    const closeViewerBackground = () => {
      if (lightbox.descriptionOpen) setViewerDescriptionOpen(false, { restoreFocus: true });
      else closeViewer();
    };
    const backdrop = $('#viewerBackdrop');
    if (backdrop) backdrop.addEventListener('click', closeViewerBackground);
    if (viewerStage) {
      let backgroundPress = null;
      viewerStage.addEventListener('pointerdown', (event) => {
        backgroundPress = event.target === viewerStage ? { x: event.clientX, y: event.clientY } : null;
      }, { passive: true });
      viewerStage.addEventListener('click', (event) => {
        const press = backgroundPress;
        backgroundPress = null;
        const projectPhoto=event.target.closest('.viewer-project-photo');
        if(projectPhoto&&!lightbox.descriptionOpen){viewerZoom.openImage(projectPhoto.querySelector('img'));return;}
        if (event.target === viewerStage) {
          // A drag that crosses the image and backdrop can also dispatch a click on the stage.
          if (event.detail === 0 || (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 10)) closeViewerBackground();
        } else if (lightbox.descriptionOpen && event.target.closest('.viewer-project-photo')) setViewerDescriptionOpen(false, { restoreFocus: true });
      });
    }

    document.addEventListener('keydown', (event) => {
      if(document.getElementById('testerReportDialog')?.open)return;
      if(event.key==='Escape'&&exploreMenuMotion.openDelay){event.preventDefault();setMobileMenu(false,true);return;}
      if (state.filtersOpen && event.key === 'Escape') {
        event.preventDefault();
        setFiltersOpen(false, { restoreFocus: true });
        return;
      }
      if (lightbox.open) {
        if (event.key === 'Escape') {
          event.preventDefault();
          if (lightbox.descriptionOpen) setViewerDescriptionOpen(false, { restoreFocus: true });
          else closeViewer();
        } else if (['ArrowLeft','ArrowRight'].includes(event.key)&&!event.altKey&&!event.ctrlKey&&!event.metaKey) {
          if(viewerProjectNavigationAllowed()&&!event.target.closest('input,textarea,select,[contenteditable=true]')){event.preventDefault();navigateViewerProject(event.key==='ArrowRight'?1:-1);}
        } else if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) {
          if (!/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
            event.preventDefault();
            const scrollTarget = lightbox.descriptionOpen && (!isMobileViewer()||viewerDescriptionPanel.contains(document.activeElement)) ? viewerDescriptionPanel : viewerStage;
            const amount = event.key.startsWith('Page') ? scrollTarget.clientHeight * .8 : 64;
            const target = event.key === 'Home' ? 0 : event.key === 'End' ? scrollTarget.scrollHeight : scrollTarget.scrollTop + (['ArrowUp', 'PageUp'].includes(event.key) ? -amount : amount);
            scrollTarget.scrollTo({ top: target, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
          }
        } else if (event.key === 'Tab') {
          const elements = focusable(viewer);
          if (!elements.length) {
            event.preventDefault();
            focusWithoutScroll(viewer);
            return;
          }
          const first = elements[0];
          const last = elements[elements.length - 1];
          if (event.shiftKey && (document.activeElement === first || !viewer.contains(document.activeElement))) {
            event.preventDefault();
            focusWithoutScroll(last);
          } else if (!event.shiftKey && (document.activeElement === last || !viewer.contains(document.activeElement))) {
            event.preventDefault();
            focusWithoutScroll(first);
          }
        }
        return;
      }
      if (event.key === 'Escape') {
        if (state.menuOpen) {
          event.preventDefault();
          setMobileMenu(false, true);
        } else if (state.view !== 'projects') {
          event.preventDefault();
          navigateTo('projects');
        }
      } else if (event.key === 'Tab' && state.menuOpen && mobileNav) {
        const elements = exploreMenuMotion.active?[burger,...focusable(exploreMenuContent),...focusable(footer)]:[burger,...focusable(mobileNav)].filter(Boolean);
        const index = elements.indexOf(document.activeElement);
        if (event.shiftKey && index <= 0) {
          event.preventDefault();
          focusWithoutScroll(elements[elements.length - 1]);
        } else if (!event.shiftKey && (index < 0 || index === elements.length - 1)) {
          event.preventDefault();
          focusWithoutScroll(elements[0]);
        }
      }
    });
    document.addEventListener('focusin', (event) => {
      if(document.getElementById('testerReportDialog')?.open||event.target.closest?.('#testerReportLaunch'))return;
      if (lightbox.open && !lightbox.closing && viewer && !viewer.contains(event.target)) {
        focusWithoutScroll(viewerClose);
      } else if (state.menuOpen && event.target !== burger && !(exploreMenuMotion.active?exploreMenuContent:mobileNav)?.contains(event.target) && !(exploreMenuMotion.active&&footer.contains(event.target))) {
        focusWithoutScroll(burger);
      }
    });

    const message = $('#cMessage');
    function resizeMessage() {
      if (!message || !message.getClientRects().length) return;
      const style = getComputedStyle(message);
      const borders = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
      message.style.height = 'auto';
      message.style.height = `${Math.max(parseFloat(style.minHeight)||48, message.scrollHeight + borders)}px`;
    }
    if (message) {
      message.style.resize = 'none';
      message.style.overflow = 'hidden';
      message.addEventListener('input', resizeMessage);
      if (document.fonts) document.fonts.ready.then(resizeMessage);
    }
    const makeSendingLabel=()=>{const label=document.createElement('span');label.className='submit-progress';label.append(document.createTextNode('Enviando'));const dots=document.createElement('span');dots.className='submit-progress-dots';dots.setAttribute('aria-hidden','true');for(let i=0;i<3;i++){const dot=document.createElement('span');dot.textContent='.';dots.append(dot);}label.append(dots);return label;};
    const contactForm = $('#contactForm');
    if (contactForm) {
      const status = $('#contactSuccess');
      const submitButton = $('[type="submit"]', contactForm);
      let sending = false;
      function showContactStatus(text, error = false) {
        if (status) {
          status.textContent = text;
          status.hidden = false;
          status.setAttribute('role', error ? 'alert' : 'status');
          status.setAttribute('aria-live', error ? 'assertive' : 'polite');
          status.classList.toggle('is-error', error);
          status.classList.add('is-visible');
        }
      }
      contactForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (sending || !contactForm.reportValidity()) return;
        const data = Object.fromEntries(new FormData(contactForm));
        const subject = String(data.assunto || '').replace(/\s+/g, ' ').trim();
        data._subject = `Portfólio Rafael San — ${subject}`;
        data._replyto = String(data.email || '').trim();
        const controls = Array.from(contactForm.querySelectorAll('input:not([type="hidden"]),textarea'));
        const readonly = controls.map(control => control.readOnly);
        const submitLabel = submitButton.querySelector('.lg-button-label') || submitButton;
        const originalLabel = submitLabel.textContent;
        sending = true;
        contactForm.setAttribute('aria-busy', 'true');
        submitButton.disabled = true;
        submitLabel.replaceChildren(makeSendingLabel());
        submitButton.classList.add('is-sending');
        controls.forEach(control => { control.readOnly = true; });
        showContactStatus('Enviando sua mensagem…');
        const controller = new AbortController();
        const pendingNotice = setTimeout(() => showContactStatus('Mensagem recebida para envio. Obrigado pelo contato.'), 20000);
        const timeout = setTimeout(() => controller.abort(), 120000);
        try {
          const response = await fetch(contactForm.dataset.endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(data),
            signal: controller.signal,
          });
          const result = await response.json().catch(() => null);
          if (!response.ok || !result || (result.success !== true && result.success !== 'true')) {
            throw new Error('Submission rejected');
          }
          showContactStatus('Mensagem enviada!\nObrigado pelo contato.');
          contactForm.reset();
        } catch (error) {
          const text = error.name === 'AbortError'
            ? 'Não foi possível confirmar o envio agora. Seus dados foram mantidos; confira seu e-mail antes de tentar novamente.'
            : navigator.onLine === false
              ? 'Você está sem conexão. Confira sua rede e tente novamente.'
              : 'Não foi possível enviar agora. Seus dados foram mantidos; tente novamente em instantes.';
          showContactStatus(text, true);
        } finally {
          clearTimeout(timeout);
          clearTimeout(pendingNotice);
          sending = false;
          contactForm.removeAttribute('aria-busy');
          submitButton.disabled = false;
          submitLabel.textContent = originalLabel;
          submitButton.classList.remove('is-sending');
          controls.forEach((control, index) => { control.readOnly = readonly[index]; });
        }
      });
      contactForm.addEventListener('reset', () => requestAnimationFrame(resizeMessage));
    }

    const cursor = $('#cursor');
    if (cursor) {
      const glyphMasks=new Map(),imageSamples=new WeakMap();let contrastFrame=0,cursorPoint={x:0,y:0};
      const colorLight=color=>{
        const values=color.match(/[\d.]+/g)?.map(Number)||[0,0,0];
        if(color.startsWith('color(srgb'))for(let i=0;i<3;i++)values[i]*=255;
        return {light:(.2126*values[0]+.7152*values[1]+.0722*values[2])/255,alpha:values[3]??1};
      };
      function glyphAtPoint(node,offset,x,y){
        if(node?.nodeType!==Node.TEXT_NODE||!node.parentElement)return null;
        const style=getComputedStyle(node.parentElement),font=`${style.fontStyle} ${style.fontWeight} 128px ${style.fontFamily}`;
        for(const index of [offset-1,offset]){
          let char=node.textContent[index];if(!char||/\s/.test(char))continue;
          const range=document.createRange();range.setStart(node,index);range.setEnd(node,index+1);const rect=range.getBoundingClientRect();
          if(!rect.width||!rect.height||x<rect.left||x>rect.right||y<rect.top||y>rect.bottom)continue;
          if(style.textTransform==='uppercase')char=char.toUpperCase();else if(style.textTransform==='lowercase')char=char.toLowerCase();
          const key=font+'|'+char;let mask=glyphMasks.get(key);
          if(!mask){
            const canvas=document.createElement('canvas'),context=canvas.getContext('2d',{willReadFrequently:true});if(!context)return null;
            context.font=font;const metrics=context.measureText(char),sample=context.measureText('Hg'),ascent=metrics.fontBoundingBoxAscent||sample.actualBoundingBoxAscent,descent=metrics.fontBoundingBoxDescent||sample.actualBoundingBoxDescent;
            canvas.width=Math.ceil(metrics.width)+8;canvas.height=Math.ceil(ascent+descent)+8;context.font=font;context.fillStyle='#fff';context.fillText(char,4,ascent+4);
            mask={pixels:context.getImageData(0,0,canvas.width,canvas.height).data,width:canvas.width,height:canvas.height,advance:metrics.width,line:ascent+descent};
            if(glyphMasks.size>160)glyphMasks.delete(glyphMasks.keys().next().value);glyphMasks.set(key,mask);
          }
          const px=Math.max(0,Math.min(mask.width-1,Math.round(4+(x-rect.left)/rect.width*mask.advance))),py=Math.max(0,Math.min(mask.height-1,Math.round(4+(y-rect.top)/rect.height*mask.line)));
          if(mask.pixels[(py*mask.width+px)*4+3]>110)return colorLight(style.color).light;
        }
        return null;
      }
      function imageAtPoint(image,x,y){
        if(!image?.complete||!image.naturalWidth)return null;
        const rect=image.getBoundingClientRect();if(x<rect.left||x>rect.right||y<rect.top||y>rect.bottom)return null;
        let sample=imageSamples.get(image);
        try{
          if(!sample||sample.src!==image.currentSrc){const canvas=document.createElement('canvas');canvas.width=canvas.height=64;const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(image,0,0,64,64);sample={src:image.currentSrc,pixels:context.getImageData(0,0,64,64).data};imageSamples.set(image,sample);}
          const style=getComputedStyle(image),scale=style.objectFit==='cover'?Math.max(rect.width/image.naturalWidth,rect.height/image.naturalHeight):Math.min(rect.width/image.naturalWidth,rect.height/image.naturalHeight);
          const u=(x-rect.left-(rect.width-image.naturalWidth*scale)/2)/(image.naturalWidth*scale),v=(y-rect.top-(rect.height-image.naturalHeight*scale)/2)/(image.naturalHeight*scale);if(u<0||u>1||v<0||v>1)return null;
          const i=(Math.min(63,Math.floor(v*64))*64+Math.min(63,Math.floor(u*64)))*4,brightness=Number(style.filter.match(/brightness\(([\d.]+)\)/)?.[1]||1);
          return (.2126*sample.pixels[i]+.7152*sample.pixels[i+1]+.0722*sample.pixels[i+2])/255*brightness;
        }catch{return null;}
      }
      function syncCursorContrast(){
        contrastFrame=0;const {x,y}=cursorPoint,element=document.elementFromPoint(x,y);if(!element)return;
        const caret=document.caretPositionFromPoint?.(x,y),range=caret?null:document.caretRangeFromPoint?.(x,y);
        const identity=element.closest('.logo,#footerSignature,#siteFooter a');
        let light=identity?colorLight(getComputedStyle(identity).color).light:null;
        if(light===null&&state.menuOpen){
          for(const word of $$('#exploreAboutName>span,#exploreAboutName>strong,#exploreNameRoles .explore-role-glyph')){
            const box=word.getBoundingClientRect(),style=getComputedStyle(word);
            const line=word.closest('.explore-role-line'),opacity=Number(style.opacity)*(line?Number(getComputedStyle(line).opacity):1);
            if(style.visibility==='hidden'||opacity<.66||x<box.left||x>box.right||y<box.top||y>box.bottom)continue;
            const node=word.firstChild;if(node?.nodeType!==Node.TEXT_NODE)continue;
            const probe=document.createRange();let low=0,high=node.length;
            while(low<high){const middle=(low+high)>>1;probe.setStart(node,0);probe.setEnd(node,middle+1);if(probe.getBoundingClientRect().right<x)low=middle+1;else high=middle;}
            light=glyphAtPoint(node,Math.min(node.length,low+1),x,y);if(light!==null)break;
          }
        }
        if(light===null)light=glyphAtPoint(caret?.offsetNode||range?.startContainer,caret?.offset??range?.startOffset,x,y);
        if(light===null&&element.closest('#viewerClose')&&element instanceof SVGElement)light=colorLight(getComputedStyle(element).stroke).light;
        if(light===null){
          const image=element.tagName==='IMG'?element:element.closest('button')?.querySelector('img');light=imageAtPoint(image,x,y);
        }
        if(light===null){
          for(let current=element;current&&current!==body;current=current.parentElement){const fill=colorLight(getComputedStyle(current).backgroundColor);if(fill.alpha>.6){light=fill.light;break;}}
        }
        if(light===null)light=colorLight(getComputedStyle(exploreMenuMotion.active?exploreMenuBackdrop:body).backgroundColor).light;
        cursor.style.backgroundColor=light>.66?getComputedStyle(root).getPropertyValue('--accent').trim():'#fff';
      }
      document.addEventListener('pointermove', (event) => {
        if (!finePointer.matches || event.pointerType === 'touch') return;
        cursor.style.left = `${event.clientX}px`;
        cursor.style.top = `${event.clientY}px`;
        cursor.classList.add('is-visible');
        const target = event.target instanceof Element ? event.target.closest('a, button, [role="button"]') : null;
        cursor.classList.toggle('over-description-toggle',!isMobileViewer()&&target===viewerDescriptionToggle);
        cursor.classList.toggle('over-menu-toggle',target===burger);
        cursor.classList.toggle('active', Boolean(target && !target.disabled && target.getAttribute('aria-disabled') !== 'true' && !target.closest('[inert]')));
        cursorPoint={x:event.clientX,y:event.clientY};if(!contrastFrame)contrastFrame=requestAnimationFrame(syncCursorContrast);
      }, { passive: true });
      document.documentElement.addEventListener('pointerleave', () => cursor.classList.remove('is-visible', 'active'));
      window.addEventListener('blur', () => cursor.classList.remove('is-visible', 'active'));
      finePointer.addEventListener('change', () => cursor.classList.remove('is-visible', 'active'));
    }

    window.addEventListener('resize', () => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        const stableMobileMenu=exploreMenuMotion.active&&document.documentElement.clientWidth<=768&&exploreMenuMotion.layoutWidth===document.documentElement.clientWidth;
        if(exploreMenuMotion.active){
          if(stableMobileMenu)updateExploreTheme();
          else{exploreMenuMotion.animation?.cancel();exploreMenuMotion.animation=null;exploreMenuMotion.contentAnimation?.cancel();exploreMenuMotion.contentAnimation=null;layoutExplorePreview();fitExploreTypography();}
        }
        else if (innerWidth > 768 && state.menuOpen) setMobileMenu(false);
        if(!stableMobileMenu)resizeMessage();
        if (!lightbox.open) return;
        if (!lightbox.closing) {
          const mobile = window.SanResponsiveImage.isMobile();
          const sameMobileLayout = mobile && lightbox.mobile &&
            lightbox.layoutWidth === document.documentElement.clientWidth &&
            lightbox.layoutPixelRatio === (window.devicePixelRatio || 1);
          // Keep the cover and album content anchored as browser bars resize.
          if (sameMobileLayout) {
            layoutViewerDescription();
            return;
          }
          ++lightbox.token;
          cancelImageAnimation();
          viewerZoom.reset();
          if (mobile !== lightbox.mobile) {
            lightbox.mobile = mobile;
            const source = imageForViewport(lightbox.item);
            viewerImage.src = source.src;
            viewerImage.alt = source.alt || lightbox.item.title || 'Projeto de Rafael San';
            viewerImage.width = source.width || 1080;
            viewerImage.height = source.height || 1340;
            renderProjectImages(lightbox.item);
          }
          resetStage({ preserveScroll: true });
          Object.assign(viewerImage.style, frameStyles(fittedRect()));
          layoutViewerDescription();
        }
      });
    }, { passive: true });
    document.addEventListener('visibilitychange', syncGalleryAvailability);

    function isOnScreen(rect) {
      return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight;
    }

    function visibleGalleryCards() {
      if (!galleryRoot) return [];
      return $$('.gallery-card', galleryRoot).flatMap((card) => {
        if (card.style.visibility === 'hidden') return [];
        const media = $('.gallery-card-media', card);
        const rect = media.getBoundingClientRect();
        return isOnScreen(rect) ? [{ media, rect, caption: $('.gallery-card-caption', card) }] : [];
      });
    }

    function startGallerySwarm(onFinish) {
      if (typeof body.animate !== 'function') return false;
      const distanceToCenter = ({ rect }) => Math.hypot(rect.left + rect.width / 2 - innerWidth / 2, rect.top + rect.height / 2 - innerHeight / 2);
      const targets = visibleGalleryCards().sort((a, b) => distanceToCenter(a) - distanceToCenter(b));
      if (!targets.length) return false;
      const layer = document.createElement('div');
      layer.className = 'swarm-intro';
      layer.setAttribute('aria-hidden', 'true');
      body.append(layer);
      body.classList.add('is-swarm-intro');
      const animations = [];
      const colors = ['#a49aff', '#87dfbf', '#ff9fc8'];
      const cursorCount = Math.min(targets.length, innerWidth <= 768 ? 2 : colors.length);
      const step = Math.min(1050, 3000 / Math.ceil(targets.length / cursorCount));
      const easing = 'cubic-bezier(.28,.66,.32,1)';
      const point = (x, y) => `translate(${x}px,${y}px)`;
      let finish = 0;

      for (let lane = 0; lane < cursorCount; lane++) {
        const laneTargets = targets.filter((_, index) => index % cursorCount === lane);
        const laneDelay = lane * 210;
        const duration = laneTargets.length * step + 640;
        const cursor = document.createElement('span');
        cursor.className = 'swarm-cursor';
        cursor.style.color = colors[lane];
        cursor.innerHTML = '<svg viewBox="0 0 24 28" fill="currentColor" aria-hidden="true"><path d="M2 2 22 17l-9-.4L9 25Z" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>';
        layer.append(cursor);
        const first = laneTargets[0].rect;
        const frames = [{ offset: 0, opacity: 0, transform: point(Math.max(8, first.left + 50 - lane * 24), Math.max(12, first.top + 72)), easing }];

        laneTargets.forEach(({ media, rect, caption }, index) => {
          const start = index * step;
          const arrive = start + step * .44;
          const draw = step * .56;
          const left = Math.max(6, rect.left);
          const top = Math.max(6, rect.top);
          const right = Math.min(innerWidth - 6, rect.right);
          const bottom = Math.min(innerHeight - 6, rect.bottom);
          const frame = document.createElement('span');
          frame.className = 'swarm-frame';
          Object.assign(frame.style, {
            left: `${left}px`, top: `${top}px`, width: `${Math.max(1, right - left)}px`,
            height: `${Math.max(1, bottom - top)}px`, color: colors[lane],
          });
          layer.prepend(frame);

          frames.push(
            { offset: arrive / duration, opacity: 1, transform: point(left, top), easing },
            { offset: (start + step) / duration, opacity: 1, transform: point(right, bottom), easing },
          );
          animations.push(frame.animate([
            { opacity: 0, transform: 'scale(.04)', offset: 0, easing },
            { opacity: .82, transform: 'scale(1)', offset: draw / (draw + 410), easing },
            { opacity: 0, transform: 'scale(1)' },
          ], { delay: laneDelay + arrive, duration: draw + 410, fill: 'both' }));

          const reveal = laneDelay + start + step * .83;
          animations.push(
            media.animate([
              { opacity: 0, clipPath: 'inset(0 0 100% 0)' },
              { opacity: 1, clipPath: 'inset(0)' },
            ], { delay: reveal, duration: 610, easing, fill: 'both' }),
            caption.animate([
              { opacity: 0, transform: 'translateY(7px)' },
              { opacity: 1, transform: 'translateY(0)' },
            ], { delay: reveal + 190, duration: 420, easing, fill: 'both' }),
          );
        });

        const last = laneTargets[laneTargets.length - 1].rect;
        frames.push({ offset: 1, opacity: 0, transform: point(Math.min(innerWidth - 6, last.right) + 14, Math.min(innerHeight - 6, last.bottom) + 16) });
        animations.push(cursor.animate(frames, { delay: laneDelay, duration, fill: 'both' }));
        finish = Math.max(finish, laneDelay + duration);
      }

      const complete = () => {
        stopSwarm?.();
        onFinish?.();
      };
      const onKeyDown = (event) => {
        if (['Tab', 'Enter', ' ', 'Escape', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key) || event.key.startsWith('Arrow')) complete();
      };
      const onMotionChange = (event) => {
        if (event.matches) complete();
      };
      const timer = setTimeout(complete, finish);
      document.addEventListener('pointerdown', complete, { capture: true, passive: true });
      document.addEventListener('wheel', complete, { capture: true, passive: true });
      document.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('resize', complete, { passive: true });
      reducedMotion.addEventListener('change', onMotionChange);
      stopSwarm = () => {
        clearTimeout(timer);
        animations.forEach((animation) => animation.cancel());
        layer.remove();
        body.classList.remove('is-swarm-intro');
        document.removeEventListener('pointerdown', complete, true);
        document.removeEventListener('wheel', complete, true);
        document.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('resize', complete);
        reducedMotion.removeEventListener('change', onMotionChange);
        stopSwarm = null;
      };
      return true;
    }

    function completePageIntro() {
      if (intro.complete) return;
      intro.complete = true;
      ++intro.token;
      cancelAnimationFrame(intro.firstFrame);
      cancelAnimationFrame(intro.secondFrame);
      if (intro.finishDecodeWait) intro.finishDecodeWait();
      if (intro.finishHintWait) intro.finishHintWait();
      clearTimeout(intro.decodeTimer);
      clearTimeout(intro.hintTimer);
      clearTimeout(intro.chromeTimer);
      stopSwarm?.();
      document.removeEventListener('click', onIntroInteraction, true);
      document.removeEventListener('keydown', onIntroKeyDown, true);
      document.removeEventListener('pointerdown', onIntroInteraction, true);
      document.removeEventListener('wheel', onIntroInteraction, true);
      window.removeEventListener('resize', onIntroInteraction);
      reducedMotion.removeEventListener('change', onIntroMotionChange);
      body.classList.add('is-gallery-ready', 'is-ready');
      updateGalleryHint();
    }

    function onIntroInteraction() {
      completePageIntro();
    }

    function onIntroKeyDown(event) {
      if (['Tab', 'Enter', ' ', 'Escape'].includes(event.key)) completePageIntro();
      else if (swarmPreview && (event.key.startsWith('Arrow') || event.key === 'Home')) completePageIntro();
    }

    function onIntroMotionChange(event) {
      if (event.matches) completePageIntro();
    }

    function decodeVisibleGalleryImages() {
      if (!galleryRoot) return Promise.resolve();
      const seen = new Set();
      const images = visibleGalleryCards().map(({ media }) => $('img', media)).filter((image) => {
        if (seen.has(image.currentSrc || image.src)) return false;
        seen.add(image.currentSrc || image.src);
        return true;
      });
      const decoding = Promise.allSettled(images.map((image) => typeof image.decode === 'function' ? image.decode() : Promise.resolve()));
      const timeout = new Promise((resolve) => {
        intro.finishDecodeWait = () => {
          clearTimeout(intro.decodeTimer);
          intro.decodeTimer = 0;
          intro.finishDecodeWait = null;
          resolve();
        };
        intro.decodeTimer = setTimeout(intro.finishDecodeWait, 1000);
      });
      return Promise.race([decoding, timeout]).then(() => {
        if (intro.finishDecodeWait) intro.finishDecodeWait();
      });
    }

    function waitForHintLeadIn() {
      const hint = $('#galleryHint');
      if (!hint) return Promise.resolve();
      return new Promise((resolve) => {
        intro.finishHintWait = () => {
          clearTimeout(intro.hintTimer);
          intro.hintTimer = 0;
          intro.finishHintWait = null;
          resolve();
        };
        const showHint = (useFallback = false) => {
          if (!intro.finishHintWait || hint.classList.contains('is-visible')) return;
          clearTimeout(intro.hintTimer);
          hint.classList.toggle('uses-fallback-font', useFallback);
          hint.classList.add('is-visible');
          intro.hintTimer = setTimeout(intro.finishHintWait, 650);
        };
        const font = `700 1em ${CSS.escape(bodyFamily)}`;
        const sample = hint.textContent;
        const faces = Array.from(document.fonts || []).filter((face) => face.family.replace(/^["']|["']$/g, '') === bodyFamily);
        if (faces.every((face) => face.status === 'loaded')) showHint();
        else {
          const showFallback = () => showHint(true);
          intro.hintTimer = setTimeout(showFallback, 400);
          document.fonts.load(font, sample).then(() => showHint(), showFallback);
        }
      });
    }

    function startPageIntro() {
      if (intro.complete) return;
      if (introMode === 'none' || reducedMotion.matches || state.view !== 'projects' || !projects.length) {
        completePageIntro();
        return;
      }
      const token = ++intro.token;
      document.addEventListener('click', onIntroInteraction, true);
      document.addEventListener('keydown', onIntroKeyDown, true);
      if (swarmPreview) {
        document.addEventListener('pointerdown', onIntroInteraction, { capture: true, passive: true });
        document.addEventListener('wheel', onIntroInteraction, { capture: true, passive: true });
        window.addEventListener('resize', onIntroInteraction, { passive: true });
      }
      reducedMotion.addEventListener('change', onIntroMotionChange);
      intro.firstFrame = requestAnimationFrame(() => {
        intro.firstFrame = 0;
        intro.secondFrame = requestAnimationFrame(async () => {
          intro.secondFrame = 0;
          // Give the centered instruction a brief lead-in while images decode in parallel.
          await Promise.all([decodeVisibleGalleryImages(), waitForHintLeadIn()]);
          if (intro.complete || token !== intro.token) return;
          const playing = swarmPreview && startGallerySwarm(completePageIntro);
          body.classList.add('is-gallery-ready');
          // Let the gallery finish revealing before the header and footer enter.
          if (!playing) intro.chromeTimer = setTimeout(completePageIntro, 2200);
        });
      });
    }

    if (galleryRoot && typeof window.SanGallery === 'function') {
      gallery = new window.SanGallery(galleryRoot, {
        items: projects,
        categories:window.SAN_CONTENT?.categories,
        initialMode: state.mode,
        lab:settings.lab,
        featuredProjectId: settings.featuredProjectId,
        onOpen: openViewer,
        onChange: onGalleryChange,
      });
      window.sanGallery = gallery;
      // Mobile trial: vertical mode capsule and interruptible card FLIP.
      const modeMedia=matchMedia('(max-width:768px)');
      const modeControl=document.createElement('button');
      modeControl.type='button';modeControl.className='mobile-gallery-mode';
      modeControl.innerHTML='<span class="mobile-mode-window"><span class="mobile-mode-label">Explorar</span></span>';
      modeControl.setAttribute('aria-label','Modo Explorar. Deslize para baixo para Grade ou para cima para Explorar');
      modeControl.setAttribute('aria-pressed','false');filterDisclosure.append(modeControl);
      const placeModeControl=()=>{modeControl.style.setProperty('--mode-filter-top',(modeMedia.matches?filterOptions.offsetTop-modeControl.offsetHeight-12:filterOptions.offsetTop+filterOptions.offsetHeight+12)+'px');modeControl.style.setProperty('--mode-filter-left',filterOptions.offsetLeft+'px');modeControl.inert=!state.filtersOpen;};
      new ResizeObserver(placeModeControl).observe(filterOptions);new MutationObserver(placeModeControl).observe(filterDisclosure,{attributes:true,attributeFilter:['class']});window.addEventListener('resize',placeModeControl,{passive:true});requestAnimationFrame(placeModeControl);
      window.SanLiquidGlass?.bindViewerButtons?.([modeControl]);window.SanLiquidGlass?.bindModeText?.(modeControl);window.SanLiquidGlass?.bindModeEntrance?.(modeControl,filterDisclosure);
      const modeTypeSource=document.querySelector('.filter-button');if(modeTypeSource){const t=getComputedStyle(modeTypeSource);Object.assign(modeControl.style,{fontFamily:t.fontFamily,fontWeight:t.fontWeight,fontSize:(parseFloat(t.fontSize)*1.1)+'px',letterSpacing:t.letterSpacing});}
      const modeTextWidth=text=>{const measure=document.createElement('span'),type=getComputedStyle(modeControl);measure.textContent=text;Object.assign(measure.style,{position:'fixed',left:'0',top:'0',visibility:'hidden',pointerEvents:'none',whiteSpace:'nowrap',fontFamily:type.fontFamily,fontWeight:type.fontWeight,fontSize:type.fontSize,fontStyle:type.fontStyle,fontStretch:type.fontStretch,letterSpacing:type.letterSpacing});document.body.append(measure);const width=measure.offsetWidth;measure.remove();return Math.ceil(width+40);};
      const fitModeControl=()=>{const text=modeControl.querySelector('.mobile-mode-reactive-text')?.textContent||modeControl.querySelector('.mobile-mode-label')?.textContent||'Explorar';modeControl.style.width=modeTextWidth(text)+'px';};
      document.fonts.ready.then(fitModeControl);modeMedia.addEventListener('change',fitModeControl);window.addEventListener('resize',fitModeControl,{passive:true});fitModeControl();
      // Demonstrate once per page load without changing gallery mode.
      let modeDemoShown=false;
      const demonstrateModeReel=()=>{
        if(!filterDisclosure.classList.contains('is-open'))return;
        if(modeDemoShown||!filterDisclosure.classList.contains('is-mode-ready'))return;
        modeDemoShown=true;if(reducedMotion.matches)return;
        const label=modeControl.querySelector('.mobile-mode-label');
        label.getAnimations().forEach(animation=>animation.cancel());modeControl.querySelectorAll('.mobile-mode-outgoing').forEach(node=>node.remove());
        const preview=label.cloneNode(true);preview.classList.add('mobile-mode-outgoing');
        (preview.querySelector('.mobile-mode-reactive-text')||preview).textContent=gallery.mode==='grid'?'Explorar':'Grade';
        preview.querySelectorAll('[style]').forEach(node=>node.removeAttribute('style'));
        label.parentElement.append(preview);
        const timing={delay:220,duration:2400,easing:'linear',fill:'backwards'};
        const originalFrames=[
          {offset:0,transform:'translateY(0) scale(1)',opacity:1,filter:'blur(0)',easing:'cubic-bezier(.22,1,.36,1)'},
          {offset:.12,transform:'translateY(0) scale(1.03)',opacity:1,filter:'blur(0)',easing:'cubic-bezier(.45,0,.25,1)'},
          {offset:.39,transform:'translateY(34px) scale(1.03)',opacity:0,filter:'blur(1px)',easing:'ease-out'},
          {offset:.5,transform:'translateY(32px) scale(1.03)',opacity:0,filter:'blur(1px)',easing:'cubic-bezier(.4,0,.2,1)'},
          {offset:.83,transform:'translateY(0) scale(1.003)',opacity:1,filter:'blur(0)',easing:'cubic-bezier(.2,0,.2,1)'},
          {offset:1,transform:'translateY(0) scale(1)',opacity:1,filter:'blur(0)'}
        ];
        const previewFrames=[
          {offset:0,transform:'translateY(-32px) scale(1.045)',opacity:0,filter:'blur(1px)'},
          {offset:.12,transform:'translateY(-32px) scale(1.045)',opacity:0,filter:'blur(1px)',easing:'cubic-bezier(.45,0,.25,1)'},
          {offset:.39,transform:'translateY(2px) scale(1.045)',opacity:1,filter:'blur(0)',easing:'ease-out'},
          {offset:.5,transform:'translateY(0) scale(1.045)',opacity:1,filter:'blur(0)',easing:'cubic-bezier(.45,0,.25,1)'},
          {offset:.83,transform:'translateY(-33px) scale(1.045)',opacity:0,filter:'blur(1px)'},
          {offset:1,transform:'translateY(-32px) scale(1)',opacity:0,filter:'blur(1px)'}
        ];
        const originalWidth=modeTextWidth(label.textContent)+'px',previewWidth=modeTextWidth(preview.textContent)+'px';
        modeControl.animate([
          {offset:0,width:originalWidth},{offset:.12,width:originalWidth,easing:'cubic-bezier(.45,0,.25,1)'},
          {offset:.39,width:previewWidth},{offset:.5,width:previewWidth,easing:'cubic-bezier(.4,0,.2,1)'},
          {offset:.83,width:originalWidth},{offset:1,width:originalWidth}
        ],timing);
        const outgoing=preview.animate(previewFrames,timing);
        outgoing.finished.then(()=>preview.remove(),()=>preview.remove());
        label.animate(originalFrames,timing);
      };
      new MutationObserver(demonstrateModeReel).observe(filterDisclosure,{attributes:true,attributeFilter:['class']});
      new MutationObserver(()=>{if(!filterDisclosure.classList.contains('is-open')){modeControl.getAnimations().forEach(a=>a.cancel());modeControl.querySelector('.mobile-mode-label').getAnimations().forEach(a=>a.cancel());modeControl.querySelectorAll('.mobile-mode-outgoing').forEach(node=>node.remove());fitModeControl();}}).observe(filterDisclosure,{attributes:true,attributeFilter:['class']});
      let modeAnimations=[],modePointer=null,modeSuppressClick=0;
      const changeMobileMode=(next,swipeDirection)=>{
        if(gallery.mode===next)return;
        modeControl.getAnimations().forEach(a=>a.cancel());
        hapticFeedback();
        const origins=new Map();
        for(const card of gallery.cards){if(!card.item||card.button.style.visibility==='hidden')continue;const r=card.button.getBoundingClientRect(),key=String(card.item.id),distance=Math.hypot(r.x+r.width/2-innerWidth/2,r.y+r.height/2-innerHeight/2);if(!origins.has(key)||distance<origins.get(key).distance)origins.set(key,{r,distance});}
        modeAnimations.forEach(a=>a.cancel());modeAnimations=[];
        state.mode=next;gallery.setMode(next);syncNavigationPresentation();
        const label=modeControl.querySelector('.mobile-mode-label'),previous=label.textContent;label.getAnimations().forEach(a=>a.cancel());modeControl.querySelectorAll('.mobile-mode-outgoing').forEach(node=>node.remove());
        (label.querySelector('.mobile-mode-reactive-text')||label).textContent=next==='grid'?'Grade':'Explorar';fitModeControl();modeControl.setAttribute('aria-pressed',String(next==='grid'));
        modeControl.setAttribute('aria-label','Modo '+label.textContent+'. Deslize para baixo para Grade ou para cima para Explorar');
        if(!reducedMotion.matches){
          const ghost=label.cloneNode(true);ghost.textContent=previous;ghost.classList.add('mobile-mode-outgoing');label.parentElement.append(ghost);
          const direction=swipeDirection||(next==='grid'?1:-1);
          ghost.animate([{transform:'translateY(0)',opacity:1},{transform:`translateY(${-direction*32}px)`,opacity:0,filter:'blur(3px)'}],{duration:360,easing:'cubic-bezier(.22,1,.36,1)'}).finished.then(()=>ghost.remove(),()=>ghost.remove());
          label.animate([{transform:`translateY(${direction*32}px)`,opacity:0,filter:'blur(3px)'},{transform:'translateY(0)',opacity:1,filter:'blur(0px)'}],{duration:420,easing:'cubic-bezier(.22,1,.36,1)'});
          for(const card of gallery.cards){if(!card.item||card.button.style.visibility==='hidden')continue;const to=card.button.getBoundingClientRect(),from=origins.get(String(card.item.id))?.r;if(!from||!to.width||!to.height)continue;
            modeAnimations.push(card.button.animate([{translate:`${from.left-to.left}px ${from.top-to.top}px`,scale:`${from.width/to.width} ${from.height/to.height}`,transformOrigin:'0 0'},{translate:'0px 0px',scale:'1 1',transformOrigin:'0 0'}],{duration:1150,easing:'cubic-bezier(.22,1,.36,1)'}));
          }
        }
        updateGalleryHint();
      };
      modeControl.addEventListener('pointerdown',e=>{if(e.button!==0)return;modePointer={id:e.pointerId,y:e.clientY,changed:false};modeControl.setPointerCapture(e.pointerId);});
      modeControl.addEventListener('pointermove',e=>{if(!modePointer||modePointer.id!==e.pointerId)return;const delta=e.clientY-modePointer.y;if(!modePointer.changed&&Math.abs(delta)>30){modePointer.changed=true;changeMobileMode(delta>0?'grid':'free',delta>0?-1:1);modeSuppressClick=performance.now()+500;}});
      for(const type of ['pointerup','pointercancel','lostpointercapture'])modeControl.addEventListener(type,()=>{modePointer=null;});
      modeControl.addEventListener('click',event=>event.preventDefault());
      modeControl.addEventListener('keydown',e=>{if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();changeMobileMode(e.key==='ArrowDown'?'grid':'free',e.key==='ArrowDown'?-1:1);}});
      modeMedia.addEventListener('change',()=>{modeAnimations.forEach(a=>a.cancel());placeModeControl();fitModeControl();});
    }
    $$('[data-filter]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.filter === state.category)));
    if (viewer) {
      viewer.hidden = true;
      viewer.inert = true;
      viewer.setAttribute('aria-hidden', 'true');
    }
    const initialView = viewFromHash();
    if (history.state?.sanHistory === 2 && history.state.sanRoot === historyRoot && history.state.sanView === initialView) {
      history.replaceState(historyEntry(initialView), '', hashForView(initialView));
    } else {
      history.replaceState(historyEntry('projects'), '', hashForView('projects'));
      if (initialView !== 'projects') history.pushState(historyEntry(initialView), '', hashForView(initialView));
    }
    applyView(initialView);
    updateGalleryHint();
    // Welcome gates the existing portfolio entrance, keeping it behind the first screen.
    const testerWelcome=$('#testerWelcome'),testerStart=$('#testerStart');
    if(testerWelcome&&testerStart&&sessionStorage.getItem('sanTesterWelcomeSeen')!=='1'){
      const savedInert=[...body.children].filter(node=>node!==testerWelcome&&!['SCRIPT','STYLE'].includes(node.tagName)).map(node=>({node,inert:node.inert}));
      savedInert.forEach(({node})=>node.inert=true);
      const copy=$('#testerWelcomeCopy');let readTimer=0,entered=false;
      const prepareWelcomeLines=()=>{
        const walker=document.createTreeWalker(copy,NodeFilter.SHOW_TEXT),nodes=[];
        while(walker.nextNode())nodes.push(walker.currentNode);
        for(const node of nodes){const fragment=document.createDocumentFragment();for(const word of node.textContent.split(/(\s+)/)){if(!word)continue;if(/^\s+$/.test(word))fragment.append(document.createTextNode(word));else{const span=document.createElement('span');span.className='tester-line-word';span.textContent=word;fragment.append(span);}}node.replaceWith(fragment);}
        let lastTop=-Infinity,line=-1;
        for(const word of copy.querySelectorAll('.tester-line-word')){const top=word.getBoundingClientRect().top;if(Math.abs(top-lastTop)>4){line++;lastTop=top;}word.style.setProperty('--welcome-line-delay',(750+line*280)+'ms');word.style.setProperty('--welcome-exit-delay',(line*55)+'ms');}
        copy.classList.add('is-prepared');
        readTimer=setTimeout(()=>{testerStart.hidden=false;},reducedMotion.matches?0:750+Math.max(0,line)*280+1250);
      };
      document.fonts.ready.then(prepareWelcomeLines);      testerWelcome.tabIndex=-1;focusWithoutScroll(testerWelcome);
      testerStart.addEventListener('click',()=>{
        if(entered)return;entered=true;try{sessionStorage.setItem('sanTesterWelcomeSeen','1')}catch{};clearTimeout(readTimer);testerStart.disabled=true;testerWelcome.classList.add('is-leaving');
        const delays=[...copy.querySelectorAll('.tester-line-word')].map(word=>parseFloat(word.style.getPropertyValue('--welcome-exit-delay'))||0);
        setTimeout(()=>{
          document.documentElement.classList.remove('tester-welcome-open');savedInert.forEach(({node,inert})=>node.inert=inert);testerWelcome.hidden=true;testerWelcome.inert=true;
          intro.complete=false;body.classList.remove('is-ready','is-gallery-ready');state.mode='free';gallery?.setMode('free');applyView('projects');history.replaceState(historyEntry('projects'),'',hashForView('projects'));syncNavigationPresentation();startPageIntro();focusWithoutScroll(galleryRoot);
        },reducedMotion.matches?0:Math.max(0,...delays)+850);
      });    }else{if(testerWelcome)testerWelcome.hidden=true;document.documentElement.classList.remove('tester-welcome-open');startPageIntro();}

    const reportDialog=$('#testerReportDialog'),reportForm=$('#testerReportForm'),reportLaunch=$('#testerReportLaunch');
    if(reportDialog&&reportForm&&reportLaunch){
      window.SanLiquidGlass?.bindReportReaction?.(reportLaunch);
      window.SanLiquidGlass?.bindModeText?.(reportLaunch,'.report-motion-label');
      const reportStatus=$('#testerReportStatus'),reportFile=$('#testerReportImage'),reportMessage=$('#testerReportMessage'),reportSend=reportForm.querySelector('[type=submit]');let reportSending=false;
      reportLaunch.addEventListener('click',()=>{if(!reportDialog.open){reportDialog.showModal();const dot=$('#cursor');if(dot){reportDialog.append(dot);if(typeof dot.showPopover==='function'){dot.setAttribute('popover','manual');dot.showPopover();}}focusWithoutScroll(reportMessage);}});
      $('#testerReportClose').addEventListener('click',()=>reportDialog.close());
      reportDialog.addEventListener('close',()=>{const dot=$('#cursor');if(dot){if(dot.hasAttribute('popover')){dot.hidePopover();dot.removeAttribute('popover');}body.append(dot);}});
      $('#testerAttachButton').addEventListener('click',()=>{if(reportSending)return;try{if(typeof reportFile.showPicker==='function')reportFile.showPicker();else reportFile.click();}catch{reportFile.click();}});
      const updateAttachmentName=()=>{const file=reportFile.files[0],name=$('#testerAttachmentName');name.textContent=file?.name||'';name.title=file?.name||'';$('#testerRemoveAttachment').hidden=!file;};
      $('#testerRemoveAttachment').addEventListener('click',()=>{if(reportSending)return;reportFile.value='';reportFile.setCustomValidity('');updateAttachmentName();focusWithoutScroll($('#testerAttachButton'));});
      reportFile.addEventListener('change',updateAttachmentName);reportForm.addEventListener('reset',()=>requestAnimationFrame(updateAttachmentName));
      let statusLayoutFrame=0;
      const layoutReportStatus=()=>{
        statusLayoutFrame=0;let track=reportStatus.querySelector('.tester-status-track');
        if(!track){const message=reportStatus.textContent;track=document.createElement('span');track.className='tester-status-track';const text=document.createElement('span');text.textContent=message;track.append(text);reportStatus.replaceChildren(track);reportStatus.title=message;}
        track.querySelector('[aria-hidden]')?.remove();
        const text=track.firstElementChild,overflow=text.getBoundingClientRect().width>reportStatus.clientWidth+1;
        reportStatus.classList.toggle('is-overflowing',overflow);
        if(overflow){const duplicate=text.cloneNode(true);duplicate.setAttribute('aria-hidden','true');track.append(duplicate);track.style.setProperty('--status-loop-duration',Math.max(8,(text.getBoundingClientRect().width+28)/28)+'s');}
      };
      const scheduleReportStatus=()=>{if(!statusLayoutFrame)statusLayoutFrame=requestAnimationFrame(layoutReportStatus);};
      new MutationObserver(()=>{if(!reportStatus.querySelector('.tester-status-track'))scheduleReportStatus();}).observe(reportStatus,{childList:true});
      new ResizeObserver(scheduleReportStatus).observe(reportStatus);
      reportDialog.addEventListener('click',event=>{if(event.target!==reportDialog)return;const r=reportDialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)reportDialog.close();});
      reportFile.addEventListener('change',()=>{reportFile.setCustomValidity('');const file=reportFile.files[0];if(file&&(!['image/png','image/jpeg','image/webp','image/gif'].includes(file.type)||file.size>10*1024*1024)){reportFile.setCustomValidity('Escolha uma imagem PNG, JPG, WebP ou GIF com até 10 MB.');reportFile.reportValidity();}});
      let reportAttempt=null;
      const finishReportAttempt=(message,success=false)=>{if(reportAttempt){clearTimeout(reportAttempt.timeout);clearTimeout(reportAttempt.deadline);reportAttempt.frame.remove();}reportAttempt=null;reportSending=false;reportSend.disabled=false;reportMessage.readOnly=false;reportForm.removeAttribute('aria-busy');reportSend.textContent='ENVIAR';reportSend.classList.remove('is-sending');if(success){reportForm.reset();reportFile.setCustomValidity('');}reportStatus.textContent=message;};
      window.addEventListener('message',event=>{if(event.origin!==location.origin||!reportAttempt||event.source!==reportAttempt.window||event.data?.type!=='san-report-confirmed'||event.data.attempt!==reportAttempt.id)return;finishReportAttempt('Reporte enviado. Obrigado por ajudar!',true);});
      reportForm.addEventListener('submit',event=>{
        event.preventDefault();if(reportSending)return;if(!reportForm.reportValidity()){reportStatus.textContent='Escreva seu relato e confira a imagem selecionada antes de enviar.';return;}
        const action=$('#contactForm')?.action;if(!action){reportStatus.textContent='O envio está indisponível. Tente novamente em instantes.';return;}
        const id=crypto.randomUUID(),target='san_report_'+id.replaceAll('-','');
        const frame=document.createElement('iframe');frame.name=target;frame.hidden=true;frame.title='Processamento do reporte';reportDialog.append(frame);const delivery=frame.contentWindow;        const next=new URL('https://rafasan.com.br/');next.searchParams.set('san-report-confirmed',id);
        for(const [name,value] of [['_next',next.href],['_url','https://rafasan.com.br/'],['contexto',`Página: ${location.href}\nModo: ${state.mode}\nTela: ${innerWidth} × ${innerHeight}\nNavegador: ${navigator.userAgent}`]]){let field=reportForm.querySelector(`input[name="${name}"]`);if(!field){field=document.createElement('input');field.type='hidden';field.name=name;reportForm.append(field);}field.value=value;}
        reportForm.action=action;reportForm.method='POST';reportForm.enctype='multipart/form-data';reportForm.target=target;
        reportSending=true;reportForm.setAttribute('aria-busy','true');reportSend.disabled=true;reportMessage.readOnly=true;reportSend.replaceChildren(makeSendingLabel());reportSend.classList.add('is-sending');reportStatus.textContent='Enviando seu reporte…';
        reportAttempt={id,window:delivery,frame,timeout:0,deadline:0};
        reportAttempt.deadline=setTimeout(()=>finishReportAttempt('Reporte recebido para envio. Obrigado por ajudar!',true),120000);
        reportAttempt.timeout=setTimeout(()=>{if(reportAttempt)reportStatus.textContent='Reporte recebido para envio. Obrigado por ajudar!';},30000);
        try{HTMLFormElement.prototype.submit.call(reportForm);}catch{finishReportAttempt('Não foi possível iniciar o envio. Seu relato e o anexo foram mantidos.');}      });
    }    const previewParams=new URLSearchParams(location.search),previewSection=previewParams.get('menu');
    if(window.parent!==window&&['localhost','127.0.0.1','[::1]'].includes(location.hostname)&&/^[a-f0-9-]{36}$/i.test(previewParams.get('preview')||'')&&['about','contact'].includes(previewSection)){
      setExploreMenu(true);
      if(previewSection==='contact')setTimeout(()=>{if(state.menuOpen)exploreMenuContent.scrollTop+=$('.explore-contact').getBoundingClientRect().top-100;},reducedMotion.matches?0:menuSettings.menuDuration+40);
    }
  };

  const start = () => window.sanReportConfirmation ? undefined : Promise.resolve(window.sanContentReady).then(initialize);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
