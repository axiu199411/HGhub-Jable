export const meta = {
  id:'jable.source', name:'Jable.TV', version:'1.0.0', protocol:1, kind:'source',
  description:'Jable.TV 首页、最新、热门、搜索、详情与 HLS 播放',
  mature:true, linkDomains:['jable.tv','www.jable.tv'], timeouts:{read:25,playback:30}
};

const site='https://jable.tv';
const paths={'latest-updates':'最新更新',hot:'热门影片'};
const clean=x=>String(x||'').replace(/\s+/g,' ').trim();
const attr=(el,key)=>clean(el && el.attr(key));
const txt=el=>clean(el && el.text());
const idOf=url=>(clean(url).match(/^(?:https?:\/\/(?:www\.)?jable\.tv)?\/(?:en\/|ja\/)?videos\/([\w-]+)\/?(?:[?#].*)?$/i)||[])[1];
const absolute=s=>s.startsWith('//')?'https:'+s:s.startsWith('/')?site+s:s;
function cards(root){
  const out=[], seen=new Set();
  for(const box of root.select('.video-img-box')){
    const a=box.first('a[href*="/videos/"]'), img=box.first('img');
    const id=idOf(attr(a,'href'));
    const title=txt(box.first('h6'))||attr(img,'alt')||attr(a,'title')||id;
    if(!id||seen.has(id)) continue;
    seen.add(id);
    const cover=absolute(attr(img,'data-src')||attr(img,'data-original')||attr(img,'src'));
    const item={id,title,type:'movie'};
    if(/^https:\/\//i.test(cover)) item.cover=cover;
    out.push(item);
  }
  return out;
}

export default hg=>{
  function fail(code,msg){throw new hg.PluginError(code,msg);}
  function pathFor(id){
    if(!/^[\w-]+$/.test(id||'')) fail('INVALID_ARGUMENT','影片编号无效');
    return '/videos/'+id+'/';
  }
  async function read(path,ctx){
    const r=await hg.http.fetch({url:site+path,headers:{Referer:site+'/',Accept:'text/html,*/*'},signal:ctx.signal,retry:1});
    if(r.status===404) fail('NOT_FOUND','页面不存在');
    if(!r.ok) fail('UPSTREAM_ERROR','Jable 返回 '+r.status);
    if(typeof r.data!=='string'||/cf-chl-|<title>Just a moment/i.test(r.data)) fail('UPSTREAM_ERROR','站点要求验证或未返回网页');
    return r.data;
  }
  async function list(path,cursor,ctx){
    const page=Number(cursor||1);
    if(!Number.isInteger(page)||page<1) fail('INVALID_ARGUMENT','页码无效');
    const doc=hg.html.parse(await read(path+(page>1?page+'/':''),ctx));
    const items=cards(doc);
    if(!items.length&&!path.startsWith('/search/')&&page===1) fail('UPSTREAM_CHANGED','无法识别列表');
    const more=doc.first('.pagination .next:not(.disabled) a')||doc.first('a[rel="next"]')||
      doc.select('.pagination a').some(a=>txt(a)===String(page+1));
    return {items,next:items.length&&more?String(page+1):null};
  }
  return {
    home:{async getSections(params,ctx){
      const doc=hg.html.parse(await read('/',ctx)), items=[];
      for(const block of doc.select('section')){
        const title=txt(block.first('h2')), group=cards(block);
        if(title&&group.length) items.push({id:'block'+items.length,title,layout:'grid',items:group});
      }
      if(!items.length){
        const group=cards(doc);
        if(!group.length) fail('UPSTREAM_CHANGED','无法识别首页');
        items.push({id:'home',title:'Jable.TV',layout:'grid',items:group});
      }
      return {items,next:null};
    }},
    catalog:{
      async getCategories(){return Object.keys(paths).map(id=>({id,label:paths[id]}));},
      async list({categoryId,cursor},ctx){
        if(!Object.keys(paths).includes(categoryId)) fail('INVALID_ARGUMENT','未知分类');
        return list('/'+categoryId+'/',cursor,ctx);
      }
    },
    search:{async search({query,cursor},ctx){
      const q=clean(query);
      if(!q||/^\.+$/.test(q)) return {items:[],next:null};
      return list('/search/'+encodeURIComponent(q)+'/',cursor,ctx);
    }},
    media:{
      async matchUrl({url}){const mediaId=idOf(url);return mediaId?{mediaId}:null;},
      async getDetail({id},ctx){
        const doc=hg.html.parse(await read(pathFor(id),ctx));
        const og=k=>attr(doc.first('meta[property="og:'+k+'"]'),'content');
        const title=og('title')||txt(doc.first('.info-header h4'))||txt(doc.first('h1'));
        if(!title) fail('UPSTREAM_CHANGED','无法识别详情');
        const detail={id,title,type:'movie',episodeCount:1,totalEpisodes:1,
          playlists:[{id:'main',label:'正片',kind:'main',episodes:[{id,index:1,label:'正片'}]}]};
        const cover=absolute(og('image'));
        if(/^https:\/\//i.test(cover)) detail.cover=cover;
        return detail;
      },
      async resolvePlayback({mediaId},ctx){
        const path=pathFor(mediaId), html=await read(path,ctx);
        const m=html.match(/\bhlsUrl\s*=\s*['"]([^'"]+)['"]/i);
        const raw=m?m[1]:attr(hg.html.parse(html).first('video source[src*=".m3u8"]'),'src');
        const url=absolute(raw.replace(/\\\//g,'/').replace(/&amp;|\\u0026/g,'&'));
        if(!/^https:\/\/[a-z0-9.-]+(?::\d+)?\/[^\s?#]*\.m3u8(?:[?#]\S*)?$/i.test(url)) fail('UPSTREAM_CHANGED','未找到可用的 HLS 地址');
        return {streams:[{url,kind:'media',format:'hls',headers:{Referer:site+path,Origin:site}}]};
      }
    }
  };
};
