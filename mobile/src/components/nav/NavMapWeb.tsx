// The navigation map for Expo Go (and the fallback in any build): the inlined Leaflet in a WebView, made to feel like
// a car navigation view. Heading-up: the map container is an oversized square rotated with a CSS transform around the
// vehicle's screen anchor (lower third), so the road ahead points up; the arrow marker is rotated by the course, which
// cancels out on screen. Movement is interpolated per animation frame between the 1 Hz fixes (smooth camera).
// No rotation plugin (leaflet-rotate is GPL-3.0, so not inlined). Dragging the map leaves follow mode (north-up again,
// so panning behaves normally); "Re-centre" brings it back.
import { useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'
import { WebView as RNWebView } from 'react-native-webview'
import { useTheme } from '../../theme/tokens'
import { Text } from '../../ui/Text'
import { LEAFLET_CSS, LEAFLET_JS } from '../map/leafletAssets.generated'
import type { NavMapProps } from './navMapTypes'

interface WebViewHandle {
  injectJavaScript: (js: string) => void
}
// Same hand-typed props as components/map/MapView (react-native-webview's own types collapse to never here).
const WebView = RNWebView as unknown as ComponentType<{
  ref?: Ref<WebViewHandle>
  originWhitelist?: string[]
  source: { html: string }
  onMessage?: (e: { nativeEvent: { data: string } }) => void
  onLoadStart?: () => void
  javaScriptEnabled?: boolean
  setSupportMultipleWindows?: boolean
  style?: StyleProp<ViewStyle>
}>

function html(col: { route: string; casing: string; traveled: string; vehicle: string; hospital: string; patient: string; surface: string; muted: string }): string {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>${LEAFLET_CSS}
html,body{margin:0;height:100%;overflow:hidden;background:${col.muted}}
#map{position:absolute;background:${col.muted};will-change:transform}
.tiles-dark{filter:grayscale(.6) invert(1) contrast(.9) brightness(.85) hue-rotate(180deg)}
.veh{width:44px;height:44px;display:flex;align-items:center;justify-content:center}
.veh svg{filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))}
.dest-h{width:26px;height:26px;border-radius:5px;background:${col.hospital};border:3px solid ${col.surface};box-sizing:border-box;color:#fff;font:bold 15px sans-serif;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 1px ${col.hospital}}
.dest-p{width:26px;height:26px;border-radius:50%;background:${col.patient};border:5px solid ${col.surface};box-sizing:border-box;box-shadow:0 0 0 1px ${col.patient}}
#attr{position:absolute;left:6px;font:11px sans-serif;color:#333;background:rgba(255,255,255,.75);padding:1px 4px;border-radius:3px;z-index:1000}
</style></head><body><div id="map"></div><div id="attr">&copy; OpenStreetMap contributors</div>
<script>${LEAFLET_JS}</script>
<script>
(function(){
var el=document.getElementById('map'),attr=document.getElementById('attr');
var map=L.map(el,{zoomControl:false,attributionControl:false,touchZoom:'center',doubleClickZoom:'center',scrollWheelZoom:'center',inertia:false,zoomSnap:0.25,fadeAnimation:false}).setView([52.0,11.7],8);
var tiles=null,dark=null;
var traveled=L.polyline([],{color:'${col.traveled}',weight:8,opacity:.85,lineCap:'round',lineJoin:'round'}).addTo(map);
var casing=L.polyline([],{color:'${col.casing}',weight:12,opacity:1,lineCap:'round',lineJoin:'round'}).addTo(map);
var ahead=L.polyline([],{color:'${col.route}',weight:8,opacity:1,lineCap:'round',lineJoin:'round'}).addTo(map);
var arrow='<div class="veh"><svg width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="${col.surface}"/><path d="M20 5 L32 33 L20 26 L8 33 Z" fill="${col.vehicle}" stroke="${col.surface}" stroke-width="1.5" stroke-linejoin="round"/></svg></div>';
var veh=null,vehEl=null,dest=null,route=[];
var insets={top:0,bottom:0},cx=0,cy=0,R=0;
var follow=true,bearing=0,cur=null,from=null,to=null,t0=0,dur=1000,lastFixAt=0,heading=0;
function post(m){window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(m);}
function setTiles(d){if(d===dark)return;dark=d;if(tiles)map.removeLayer(tiles);tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,maxNativeZoom:19,keepBuffer:4,className:d?'tiles-dark':''}).addTo(map);}
function layout(){
  var W=window.innerWidth,H=window.innerHeight;
  var free=Math.max(120,H-insets.top-insets.bottom);
  cx=W/2;cy=Math.min(H-insets.bottom-Math.max(80,free*0.22),insets.top+free*0.78);
  if(!(cy>0))cy=H*0.7;
  R=Math.ceil(Math.max(Math.hypot(cx,cy),Math.hypot(W-cx,cy),Math.hypot(cx,H-cy),Math.hypot(W-cx,H-cy)))+8;
  el.style.left=(cx-R)+'px';el.style.top=(cy-R)+'px';el.style.width=(2*R)+'px';el.style.height=(2*R)+'px';
  el.style.transformOrigin='50% 50%';
  attr.style.bottom=(insets.bottom+4)+'px';
  map.invalidateSize({pan:false});
}
function norm(a){a%=360;return a<0?a+360:a;}
function diff(a,b){var d=norm(b-a);return d>180?d-360:d;}
function fitRoute(){
  if(route.length<2)return;
  var W=window.innerWidth,H=window.innerHeight;
  map.fitBounds(L.latLngBounds(route),{paddingTopLeft:[R-cx+24,R-cy+insets.top+24],paddingBottomRight:[R-(W-cx)+24,R-(H-cy)+insets.bottom+24],maxZoom:16,animate:false});
}
function centreOn(ll){
  var p=map.latLngToContainerPoint(ll),c=map.getSize().divideBy(2),o=p.subtract(c);
  if(Math.abs(o.x)>=1||Math.abs(o.y)>=1)map.panBy(o,{animate:false,noMoveStart:true});
}
var zooming=false;map.on('zoomstart',function(){zooming=true;});map.on('zoomend',function(){zooming=false;});
map.on('dragstart',function(){if(follow){follow=false;post('pan');}});
window.nav={
  config:function(d){insets=d.insets||insets;setTiles(!!d.dark);layout();},
  route:function(d){
    route=d.points||[];casing.setLatLngs(route);ahead.setLatLngs(route);traveled.setLatLngs([]);
    if(dest){map.removeLayer(dest);dest=null;}
    if(d.dest){dest=L.marker(d.dest.at,{interactive:false,icon:L.divIcon({className:'',html:d.dest.kind==='hospital'?'<div class="dest-h">H</div>':'<div class="dest-p"></div>',iconSize:[26,26],iconAnchor:[13,13]})}).addTo(map);}
    if(!cur)fitRoute();
  },
  split:function(d){
    if(route.length<2)return;
    var i=Math.max(0,Math.min(route.length-2,d.seg));
    var done=route.slice(0,i+1);done.push(d.at);
    var rest=[d.at].concat(route.slice(i+1));
    traveled.setLatLngs(done);casing.setLatLngs(rest);ahead.setLatLngs(rest);
  },
  fix:function(d){
    var now=performance.now();
    var nx={lat:d.at[0],lng:d.at[1],h:d.heading};
    if(!cur){cur=nx;from=nx;to=nx;heading=nx.h;bearing=follow?nx.h:0;
      veh=L.marker([nx.lat,nx.lng],{interactive:false,zIndexOffset:2000,icon:L.divIcon({className:'',html:arrow,iconSize:[44,44],iconAnchor:[22,22]})}).addTo(map);
      vehEl=veh.getElement().firstChild;
      if(follow)map.setView([nx.lat,nx.lng],Math.max(map.getZoom(),16.5),{animate:false});
    }
    from={lat:cur.lat,lng:cur.lng,h:cur.h};
    to={lat:nx.lat,lng:nx.lng,h:from.h+diff(from.h,nx.h)};
    var gap=lastFixAt?now-lastFixAt:1000;lastFixAt=now;
    dur=Math.max(250,Math.min(1600,gap*1.05));t0=now;
    if(d.jump){from=to;cur={lat:to.lat,lng:to.lng,h:to.h};}
  },
  follow:function(on){
    follow=!!on;
    if(follow&&cur)map.setView([cur.lat,cur.lng],Math.max(map.getZoom(),16),{animate:false});
    if(!follow&&!cur)fitRoute();
  },
  overview:function(){follow=false;fitRoute();},
  zoom:function(dz){map.setZoom(map.getZoom()+dz);}
};
function frame(now){
  if(from&&to&&cur){
    var k=Math.min(1,(now-t0)/dur);
    cur={lat:from.lat+(to.lat-from.lat)*k,lng:from.lng+(to.lng-from.lng)*k,h:from.h+(to.h-from.h)*k};
    veh.setLatLng([cur.lat,cur.lng]);
    if(follow&&!zooming)centreOn([cur.lat,cur.lng]);
  }
  var target=follow&&cur?cur.h:0;
  var dd=diff(bearing,target);
  bearing=Math.abs(dd)<0.05?target:bearing+dd*0.12;
  el.style.transform='rotate('+(-bearing).toFixed(2)+'deg)';
  if(vehEl&&cur)vehEl.style.transform='rotate('+cur.h.toFixed(1)+'deg)';
  requestAnimationFrame(frame);
}
window.addEventListener('resize',layout);
layout();setTiles(false);requestAnimationFrame(frame);
post('ready');
})();
</script></body></html>`
}

export function NavMapWeb({ route, dest, vehicle, split, follow, onUserPan, insets, overviewTick }: NavMapProps) {
  const { c, dark } = useTheme()
  const ref = useRef<WebViewHandle>(null)
  const [ready, setReady] = useState(false)
  const source = useMemo(
    () => ({
      html: html({ route: c.info, casing: dark ? '#0b2a52' : '#ffffff', traveled: c.grayVivid, vehicle: c.info, hospital: c.info, patient: c.error, surface: '#ffffff', muted: c.muted }),
    }),
    // Built once per colour scheme; everything else goes in through window.nav.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dark],
  )
  const run = (js: string) => ref.current?.injectJavaScript(`window.nav&&(${js});true;`)

  const configJson = JSON.stringify({ insets, dark })
  useEffect(() => {
    if (ready) run(`nav.config(${configJson})`)
  }, [ready, configJson])

  const routeJson = useMemo(() => JSON.stringify({ points: route, dest }), [route, dest])
  useEffect(() => {
    if (ready) run(`nav.route(${routeJson})`)
  }, [ready, routeJson])

  const fixJson = vehicle ? JSON.stringify({ at: vehicle.at, heading: vehicle.heading, jump: vehicle.jump ?? false }) : null
  useEffect(() => {
    if (ready && fixJson) run(`nav.fix(${fixJson})`)
  }, [ready, fixJson])

  const splitJson = split ? JSON.stringify(split) : null
  useEffect(() => {
    if (ready && splitJson) run(`nav.split(${splitJson})`)
  }, [ready, splitJson])

  useEffect(() => {
    if (ready) run(`nav.follow(${follow})`)
  }, [ready, follow])

  useEffect(() => {
    if (ready && overviewTick) run('nav.overview()')
  }, [ready, overviewTick])

  return (
    <View style={{ flex: 1, backgroundColor: c.muted }}>
      <WebView
        ref={ref}
        originWhitelist={['*']}
        source={source}
        onMessage={(e) => {
          const m = e.nativeEvent.data
          if (m === 'ready') setReady(true)
          else if (m === 'pan') onUserPan()
        }}
        onLoadStart={() => setReady(false)}
        javaScriptEnabled
        setSupportMultipleWindows={false}
        style={{ flex: 1, backgroundColor: 'transparent' }}
      />
      {!ready && (
        <View style={{ position: 'absolute', top: '50%', left: 0, right: 0, alignItems: 'center' }}>
          <Text color="secondary">Loading the map…</Text>
        </View>
      )}
    </View>
  )
}

