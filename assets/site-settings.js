(() => {
  'use strict';

  const menuFonts=Object.freeze(['Humane','Anton','Inter','ThunderHC']);
  const menuRoleDefaults=Object.freeze({
    chrome:{font:'Anton',scale:100,lineHeight:100,letterSpacing:0,weight:400,emphasisWeight:400},
    body:{font:'Inter',scale:100,lineHeight:100,letterSpacing:0,weight:200,emphasisWeight:700},
    name:{font:'Humane',scale:100,lineHeight:100,letterSpacing:0,weight:300,emphasisWeight:700},
    contact:{font:'Humane',scale:100,lineHeight:100,letterSpacing:0,weight:300,emphasisWeight:700},
    email:{font:'Humane',scale:100,lineHeight:100,letterSpacing:0,weight:300,emphasisWeight:300},
    galleryCategory:{font:'Humane',scale:100,lineHeight:100,letterSpacing:0,weight:300,emphasisWeight:300},
    galleryTitle:{font:'Humane',scale:100,lineHeight:100,letterSpacing:0,weight:400,emphasisWeight:400},
    imageCategory:{font:'Humane',scale:100,lineHeight:100,letterSpacing:0,weight:300,emphasisWeight:300},
    imageTitle:{font:'Humane',scale:100,lineHeight:100,letterSpacing:0,weight:400,emphasisWeight:400},
    imageDescription:{font:'Inter',scale:100,lineHeight:100,letterSpacing:0,weight:200,emphasisWeight:700},
    roles:{font:'ThunderHC',scale:100,lineHeight:100,letterSpacing:-.025,weight:600,emphasisWeight:600},
  });
  function menuFontWeights(font){return font==='Anton'?[400]:Array.from({length:font==='Humane'?7:9},(_,index)=>(index+1)*100);}
  function menuFontFamily(key,library=[]){return key==='ThunderHC'?'Thunder HC':menuFonts.includes(key)?key:fontFamily(key,library);}
  function normalizeMenuSettings(value,library=[]){
    const input=value&&typeof value==='object'&&!Array.isArray(value)?value:{};
    const number=(key,min,max,fallback)=>Number.isFinite(input[key])&&input[key]>=min&&input[key]<=max?input[key]:fallback;
    const text=(key,fallback,max)=>typeof input[key]==='string'?input[key].replace(/\r\n?/g,'\n').trim().slice(0,max):fallback;
    const color=(key,fallback)=>/^#[a-f\d]{6}$/i.test(input[key])?input[key]:fallback;
    const optionalColor=key=>input[key]===null||input[key]===''?null:color(key,null);
    const email=(key,fallback)=>{const result=text(key,fallback,254);return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(result)?result:fallback;};
    const fontIds=new Set([...menuFonts,...library.map(item=>item.id)]),typography={};
    for(const [role,fallback] of Object.entries(menuRoleDefaults)){
      const item=input.typography?.[role]||{},font=fontIds.has(item.font)?item.font:fallback.font,weights=menuFontWeights(font);
      const closest=(key,base)=>weights.reduce((best,weight)=>Math.abs(weight-(Number.isFinite(item[key])?item[key]:base))<Math.abs(best-(Number.isFinite(item[key])?item[key]:base))?weight:best,weights[0]);
      const valid=(key,min,max)=>Number.isFinite(item[key])&&item[key]>=min&&item[key]<=max?item[key]:fallback[key];
      typography[role]={font,scale:valid('scale',50,180),lineHeight:valid('lineHeight',50,200),letterSpacing:valid('letterSpacing',-.15,.5),weight:closest('weight',fallback.weight),emphasisWeight:closest('emphasisWeight',fallback.emphasisWeight)};
    }
    let creditUrl=text('creditUrl','https://rajputrajesh-448.gumroad.com/',2048);
    if(creditUrl)try{const url=new URL(creditUrl);if(url.protocol!=='https:'||url.username||url.password)throw new Error();creditUrl=url.href;}catch{creditUrl='https://rajputrajesh-448.gumroad.com/';}
    const output={
      typography,nameLabel:text('nameLabel','eu',40),contactLabel:text('contactLabel','contato',40),
      professions:text('professions','ilustrador\ndesigner gráfico\ndiretor de arte',240).split('\n').map(line=>line.trim()).filter(Boolean).slice(0,3).join('\n'),
      professionsUnderlineRanges:rebaseRanges(typeof input.professions==='string'?input.professions:'',text('professions','ilustrador\ndesigner gráfico\ndiretor de arte',240).split('\n').map(line=>line.trim()).filter(Boolean).slice(0,3).join('\n'),input.professionsUnderlineRanges),professionsAlign:['left','center','right','justify-left','justify-right'].includes(input.professionsAlign)?input.professionsAlign:'default',
      textColors:Object.fromEntries(['identity','firstName','lastName','nameLabel','professions','presentation','contact','contactLabel','emailAddress'].map(key=>[key,/^#[a-f\d]{6}$/i.test(input.textColors?.[key])?input.textColors[key]:null])),
      fieldFormatting:Object.fromEntries(['firstName','lastName','nameLabel','contactLabel','emailAddress'].map(key=>{const f=input.fieldFormatting?.[key]||{};return[key,{align:['left','center','right','justify-left','justify-right'].includes(f.align)?f.align:'default',underlineRanges:normalizeRanges(f.underlineRanges,254),boldRanges:normalizeRanges(f.boldRanges,254)}];})),
      imageDetailsBackground:color('imageDetailsBackground','#1c1c1c'),
      aboutBackground:optionalColor('aboutBackground'),contactBackground:color('contactBackground','#000000'),aboutText:color('aboutText','#ffffff'),contactText:color('contactText','#ffffff'),contactHeading:optionalColor('contactHeading'),
      emailAddress:email('emailAddress','contato@rafasan.com.br'),formRecipient:email('formRecipient','98c0122a3bd5bf45ba979f8f0fbf2861'),
      creditFonts:text('creditFonts','Humane\nThunder',160),creditAuthor:text('creditAuthor','Rajesh Rajput',100),creditUrl,creditColor:color('creditColor','#313135'),creditScale:number('creditScale',50,150,100),creditLineHeight:number('creditLineHeight',100,200,120),
      rolesEnabled:input.rolesEnabled!==false,emailAnimation:input.emailAnimation!==false,
      menuDuration:number('menuDuration',200,1600,760),revealDuration:number('revealDuration',200,1600,900),themeDuration:number('themeDuration',200,1800,850),nameDuration:number('nameDuration',200,2000,1100),emailDelay:number('emailDelay',0,5000,700),emailDuration:number('emailDuration',200,2000,700),
    };
    for(const device of ['Desktop','Mobile']){
      output['previewHeight'+device]=number('previewHeight'+device,50,150,100);
      for(const gap of ['labelGap','introGap','contactGap'])output[gap+device]=number(gap+device,30,200,100);
    }
    return output;
  }

  const defaults = Object.freeze({
    accent: '#1106ec',
    backgroundColor: '#000000',
    bodyColor: null,
    chromeColor: '#ffffff',
    contactColor: '#ffffff',
    marqueeColor: null,
    chromeFont: 'Humane',
    bodyFont: 'Inter',
    contactFont: 'Humane',
    marqueeFont: 'Inter',
    chromeScale: 100,
    bodyScale: 100,
    contactScale: 100,
    marqueeScale: 100,
    fontLibrary: Object.freeze([]),
    headerBlur: true,
    headerFade: true,
    footerBlur: true,
    footerFade: true,
    intro: 'smooth',
    textSpeed: 'normal',
    galleryMode: 'free',
    galleryModes: Object.freeze({free:true,grid:true,list:true}),
    featuredProjectId: null,
    contactTitle: 'TEM UM PROJETO LEGAL?\nME MANDA UM OI!',
    contactAlign: 'center',
    contactUnderline: 'me manda um oi',
    typography:normalizeTypography(),
    lab:normalizeLab(),
    menu:normalizeMenuSettings(),
    instagram: 'https://www.instagram.com/nemosanestrela',
    behance: '',
    footerSignature: '©SAN 2026',
  });

  const underlines = Object.freeze({
    firstUnderline: 'Para mim, criar é um processo de descoberta, uma maneira de traduzir pensamentos, referências e experiências em algo visual',
    lastUnderline: 'uma mistura de experiências, influências e um desejo constante de continuar explorando o novo',
  });

  const limits = Object.freeze({ projectDescription: 10000, contactTitle: 160, socialUrl: 2048, footerSignature: 100, underline: 12000 });
  const fonts = Object.freeze(['Humane', 'Inter']);
  // Existing saved portfolios keep working without rewriting their content file.
  const normalizeFontKey = value => value === 'Anton' ? 'Humane' : value;
  const defaultCategories=Object.freeze([{id:'brand',label:'Brand'},{id:'ecommerce',label:'E-commerce'},{id:'illustration',label:'Ilustração'}].map(Object.freeze));
  const categoryIdPattern=/^category-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  function normalizeCategories(value){
    const list=defaultCategories.map(item=>({...item})),ids=new Set(list.map(item=>item.id)),labels=new Set(list.map(item=>item.label.toLocaleLowerCase('pt-BR')));
    for(const item of Array.isArray(value)?value:[]){
      const label=typeof item?.label==='string'?item.label.trim():'';
      if(!categoryIdPattern.test(item?.id)||!label||label.length>60||ids.has(item.id)||labels.has(label.toLocaleLowerCase('pt-BR')))continue;
      list.push({id:item.id,label});ids.add(item.id);labels.add(label.toLocaleLowerCase('pt-BR'));
    }
    return list;
  }
  const fontLimits = Object.freeze({ count: 30, name: 80, url: 2048, bytes: 10 * 1024 * 1024 });
  const fontIdPattern = /^font-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  const fontUploadPath = /^assets\/fonts\/uploads\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(?:woff2?|ttf|otf)$/i;
  const fontNamePattern = /^[\p{L}\p{N} _-]{1,80}$/u;

  function parseFontLink(value) {
    if (typeof value !== 'string') return null;
    const source = value.trim();
    if (!source || source.length > fontLimits.url || /[\s\\]/.test(source)) return null;
    try {
      let url = new URL(source);
      if (url.protocol !== 'https:' || url.username || url.password) return null;
      url.hash = '';
      if (url.origin === 'https://fonts.google.com') {
        const specimen = url.pathname.match(/^\/specimen\/([^/]+)\/?$/);
        if (!specimen) return null;
        const family = decodeURIComponent(specimen[1]).replace(/\+/g, ' ');
        if (!fontNamePattern.test(family)) return null;
        url = new URL('https://fonts.googleapis.com/css2');
        url.searchParams.set('family', family);
      }
      if (url.origin === 'https://fonts.googleapis.com') {
        const families = url.searchParams.getAll('family');
        if (!['/css', '/css2'].includes(url.pathname) || families.length !== 1) return null;
        const family = families[0].split(':')[0].trim();
        if (!fontNamePattern.test(family)) return null;
        if (!url.searchParams.has('display')) url.searchParams.set('display', 'swap');
        return url.href.length <= fontLimits.url ? { kind: 'google', src: url.href, family } : null;
      }
      if (!/\.(?:woff2?|ttf|otf)$/i.test(url.pathname) || url.href.length > fontLimits.url) return null;
      return { kind: 'link', src: url.href };
    } catch {
      return null;
    }
  }

  function fontFamily(key, library = []) {
    key=normalizeFontKey(key);
    if (fonts.includes(key)) return key;
    const entry = library.find((font) => font.id === key);
    if (!entry) return undefined;
    return entry.kind === 'google' ? entry.family : `SAN ${entry.id}`;
  }

  function normalizeRanges(ranges,length){
    const result=[];
    for(const item of (Array.isArray(ranges)?ranges:[]).filter(r=>r&&Number.isInteger(r.start)&&Number.isInteger(r.end)).map(r=>({start:Math.max(0,Math.min(length,r.start)),end:Math.max(0,Math.min(length,r.end))})).filter(r=>r.end>r.start).sort((a,b)=>a.start-b.start||a.end-b.end)){
      const last=result.at(-1);if(last&&item.start<=last.end)last.end=Math.max(last.end,item.end);else result.push(item);
    }return result;
  }
  function plainTextMap(text){
    const skip=new Set();for(const match of text.matchAll(/\*\*([\s\S]+?)\*\*/g)){skip.add(match.index);skip.add(match.index+1);skip.add(match.index+match[0].length-2);skip.add(match.index+match[0].length-1);}
    let plain='';const offsets=[];for(let i=0;i<text.length;i++)if(!skip.has(i)){offsets.push(i);plain+=text[i];}return {plain,offsets};
  }
  function legacyRanges(text,phrase,ignoreCase=false){
    if(!phrase)return [];const {plain,offsets}=plainTextMap(text);let normalized='';const map=[];
    for(let i=0;i<plain.length;i++){if(/\s/.test(plain[i])){if(!normalized||normalized.endsWith(' '))continue;normalized+=' ';}else normalized+=plain[i];map.push(offsets[i]);}
    const target=String(phrase).replace(/\s+/g,' ').trim(),start=(ignoreCase?normalized.toLocaleLowerCase():normalized).indexOf(ignoreCase?target.toLocaleLowerCase():target);
    return start>=0&&target?[{start:map[start],end:map[start+target.length-1]+1}]:[];
  }
  function rebaseRanges(before,after,ranges){
    let prefix=0;while(prefix<before.length&&prefix<after.length&&before[prefix]===after[prefix])prefix++;
    let end=before.length,nextEnd=after.length;while(end>prefix&&nextEnd>prefix&&before[end-1]===after[nextEnd-1]){end--;nextEnd--;}
    const shift=nextEnd-end;return normalizeRanges(normalizeRanges(ranges,before.length).map(r=>r.end<=prefix?r:r.start>=end?{start:r.start+shift,end:r.end+shift}:{start:r.start<prefix?r.start:prefix,end:r.end>end?r.end+shift:nextEnd}),after.length);
  }
  function trimRanges(text,ranges){const raw=text.replace(/\r\n?/g,'\n'),offset=raw.length-raw.trimStart().length;return normalizeRanges(normalizeRanges(ranges,raw.length).map(r=>({start:r.start-offset,end:r.end-offset})),raw.trim().length);}
  function renderedRanges(text,ranges,single=false){
    const result=[],parts=[];if(single)parts.push({text,start:0});else{let start=0;for(const separator of text.matchAll(/\n\s*\n/g)){parts.push({text:text.slice(start,separator.index),start});start=separator.index+separator[0].length;}parts.push({text:text.slice(start),start});}
    let paragraph=0;for(const part of parts){const value=single?part.text:part.text.trim();if(!value)continue;const base=part.start+(single?0:part.text.length-part.text.trimStart().length),{offsets}=plainTextMap(value);
      for(const range of normalizeRanges(ranges,text.length)){const start=offsets.filter(index=>base+index<range.start).length,end=offsets.filter(index=>base+index<range.end).length;if(end>start)result.push({paragraph,start,end});}paragraph++;
    }return result;
  }
  const textFormatting=Object.freeze({normalizeRanges,plainTextMap,legacyRanges,rebaseRanges,trimRanges,renderedRanges});
  function normalizeTypography(value){
    const output={};for(const device of ['desktop','mobile']){output[device]={};for(const role of ['chrome','body','contact','marquee']){const item=value?.[device]?.[role]||{};output[device][role]={lineHeight:Number.isFinite(item.lineHeight)&&item.lineHeight>=50&&item.lineHeight<=220?item.lineHeight:100,letterSpacing:Number.isFinite(item.letterSpacing)&&item.letterSpacing>=-.15&&item.letterSpacing<=.5?item.letterSpacing:0,fontWeight:Number.isInteger(item.fontWeight)&&item.fontWeight>=100&&item.fontWeight<=900?item.fontWeight:null};}}return output;
  }
  function normalizeGalleryModes(value){
    return Object.fromEntries(['free','grid','list'].map(mode=>[mode,typeof value?.[mode]==='boolean'?value[mode]:true]));
  }
  function resolveGalleryMode(value,modes){
    const requested=['free','grid','list'].includes(value)?value:'free',available=normalizeGalleryModes(modes);
    return available[requested]||!Object.values(available).some(Boolean)?requested:Object.keys(available).find(mode=>available[mode]);
  }
  function normalizeLab(value){
    const number=(key,min,max,fallback)=>Number.isFinite(value?.[key])&&value[key]>=min&&value[key]<=max?value[key]:fallback;
    return {enabled:value?.enabled===true,margins:number('margins',50,200,100),spacing:number('spacing',50,200,100),coverSize:number('coverSize',60,150,100),radius:number('radius',0,80,24)};
  }
  function applyDesktopLab(value){
    const config=normalizeLab(value);
    document.getElementById('san-desktop-lab')?.remove();
    if(!config.enabled)return;
    const style=document.createElement('style');style.id='san-desktop-lab';
    const margins=config.margins/100,spacing=config.spacing/100;
    style.textContent=`@media(min-width:769px){
      :root{--gutter:clamp(${24*margins}px,${3.333*margins}vw,${64*margins}px);--radius:${config.radius}px}
      .is-grid .gallery-plane{gap:${67.2*spacing}px ${44.8*spacing}px}
      .about-photo{margin-block:clamp(${44*spacing}px,${5*spacing}vw,${84*spacing}px)}
      .about-copy p{margin-bottom:${22*spacing}px}
      .contact-layout{gap:clamp(${72*spacing}px,${7*spacing}vw,${112*spacing}px)}
    }`;
    document.head.append(style);
  }
  function applyTypography(value){
    const config=normalizeTypography(value),selectors={chrome:'.site-header,.site-header a,.site-header button,.mobile-nav,.mobile-nav a,.site-footer,.site-footer a,.view-switch,.view-switch button,.filters,.filters button',body:'.gallery-hint,.gallery-meta,.viewer-cat,.viewer-title,.viewer-info-card,.about-copy p,.about-roles,.contact-form label,.contact-form input,.contact-form textarea,.contact-form button,.contact-status',contact:'.contact-title',marquee:'.about-marquee-track'};
    if(!Object.values(config).some(device=>Object.values(device).some(v=>v.lineHeight!==100||v.letterSpacing!==0||v.fontWeight!==null)))return {destroy(){}};
    const originals=new Map(),mobile=matchMedia('(max-width:768px)');let frame=0,dead=false;
    function sync(){frame=0;if(dead)return;for(const [el,style] of originals)if(el.isConnected)for(const key of ['lineHeight','letterSpacing','fontWeight'])el.style[key]=style[key];const records=[];
      for(const [role,selector] of Object.entries(selectors))for(const el of document.querySelectorAll(selector)){if(!originals.has(el))originals.set(el,Object.fromEntries(['lineHeight','letterSpacing','fontWeight'].map(key=>[key,el.style[key]])));const css=getComputedStyle(el);records.push({el,role,lineHeight:parseFloat(css.lineHeight)||parseFloat(css.fontSize)*1.2,spacing:parseFloat(css.letterSpacing)||0,size:parseFloat(css.fontSize)});}
      for(const record of records){const choice=config[mobile.matches?'mobile':'desktop'][record.role],{el}=record;if(choice.lineHeight!==100)el.style.lineHeight=record.lineHeight*choice.lineHeight/100+'px';if(choice.letterSpacing!==0)el.style.letterSpacing=record.spacing+record.size*choice.letterSpacing+'px';if(choice.fontWeight!==null)el.style.fontWeight=choice.fontWeight;}
    }
    const schedule=()=>{if(!frame&&!dead)frame=requestAnimationFrame(sync);};const observer=new MutationObserver(records=>{if(records.some(record=>record.addedNodes.length||record.removedNodes.length))schedule();});observer.observe(document.body,{childList:true,subtree:true});window.addEventListener('resize',schedule);mobile.addEventListener('change',schedule);document.fonts?.ready.then(schedule);sync();return {destroy(){dead=true;cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('resize',schedule);mobile.removeEventListener('change',schedule);for(const [el,style] of originals)for(const key of ['lineHeight','letterSpacing','fontWeight'])el.style[key]=style[key];}};
  }
  const settings = Object.freeze({
    defaults, underlines, limits, fonts, fontLimits, fontIdPattern, fontUploadPath, parseFontLink, fontFamily,normalizeFontKey,textFormatting,normalizeTypography,applyTypography,normalizeLab,applyDesktopLab,defaultCategories,categoryIdPattern,normalizeCategories,normalizeGalleryModes,resolveGalleryMode,menuFonts,menuRoleDefaults,menuFontWeights,menuFontFamily,normalizeMenuSettings,
  });

  if (typeof module === 'object' && module.exports) module.exports = settings;
  else window.SanSiteSettings = settings;
})();
