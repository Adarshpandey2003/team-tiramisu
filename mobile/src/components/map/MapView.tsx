// The web's components/MapView (react-leaflet) for React Native: the same Leaflet, inlined, in a WebView.
// Pins follow the web's styles (index.css .tib-pin-*): incident red dot, thrombectomy centre blue square, stroke unit
// ring, the unit's base dark dot. Routes: mothership solid blue, drip-and-ship dashed grey, as on the web maps.
// Tiles: OpenStreetMap (internet needed); without them the pins and lines still draw on a blank background.
import { useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'
import { WebView as RNWebView } from 'react-native-webview'
import type { LatLng } from '../../shared/lib/geo'
import { useTheme } from '../../theme/tokens'
import { Text } from '../../ui/Text'
import { LEAFLET_CSS, LEAFLET_JS } from './leafletAssets.generated'

interface WebViewHandle {
  injectJavaScript: (js: string) => void
}
// react-native-webview types its props as IOS & Android & Windows props, which collapse to `never` under the current
// React types; only the props used here, typed by hand.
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

export interface MapPin {
  at: LatLng
  kind: 'incident' | 'tc' | 'su' | 'base' | 'vehicle'
  label: string
}

export interface MapLine {
  points: LatLng[]
  style: 'mothership' | 'drip_and_ship'
}

export interface MapData {
  pins: MapPin[]
  lines: MapLine[]
  /** Fit the view to these points (else the pins). */
  fit?: LatLng[]
  maxZoom?: number
  dark?: boolean
}

function html(colors: { error: string; blue: string; primary: string; surface: string; grey: string; muted: string }): string {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>${LEAFLET_CSS}
html,body,#map{margin:0;height:100%;background:${colors.muted}}
.pin{display:block;box-sizing:border-box}
.incident{width:22px;height:22px;border-radius:50%;background:${colors.error};border:4px solid ${colors.surface};box-shadow:0 0 0 1px ${colors.error}}
.tc{width:16px;height:16px;border-radius:3px;background:${colors.blue};border:2px solid ${colors.surface};box-shadow:0 0 0 1px ${colors.blue}}
.su{width:14px;height:14px;border-radius:50%;background:${colors.surface};border:3px solid ${colors.primary}}
.base{width:16px;height:16px;border-radius:50%;background:${colors.primary};border:3px solid ${colors.surface}}
.vehicle{width:22px;height:22px;border-radius:50%;background:${colors.blue};border:4px solid ${colors.surface}}
.tiles-dark{filter:grayscale(1) invert(1) contrast(.85) brightness(.9)}
.tiles-light{filter:grayscale(1) contrast(.85) brightness(1.06)}
.leaflet-tooltip{font:13px sans-serif}
</style></head><body><div id="map"></div>
<script>${LEAFLET_JS}</script>
<script>
var map=L.map('map',{zoomControl:true,attributionControl:true}).setView([52.0,11.7],8);
var tiles=null;var layer=L.layerGroup().addTo(map);
function setTiles(dark){if(tiles)map.removeLayer(tiles);tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,className:dark?'tiles-dark':'tiles-light',attribution:'&copy; OpenStreetMap'}).addTo(map);}
window.tibUpdate=function(d){
  setTiles(!!d.dark);layer.clearLayers();var pts=[];
  (d.lines||[]).forEach(function(l){var mother=l.style==='mothership';L.polyline(l.points,{color:mother?'${colors.blue}':'${colors.grey}',weight:mother?5:3,dashArray:mother?null:'6 6',opacity:.9}).addTo(layer);});
  (d.pins||[]).forEach(function(p){var s={incident:22,tc:16,su:14,base:16,vehicle:22}[p.kind]||14;
    L.marker(p.at,{icon:L.divIcon({className:'',html:'<span class="pin '+p.kind+'"></span>',iconSize:[s,s],iconAnchor:[s/2,s/2]}),zIndexOffset:p.kind==='incident'?1000:0}).bindTooltip(p.label,{direction:'top',offset:[0,-10]}).addTo(layer);pts.push(p.at);});
  var fit=(d.fit&&d.fit.length)?d.fit:pts;
  if(fit.length===1)map.setView(fit[0],d.maxZoom||13);else if(fit.length>1)map.fitBounds(L.latLngBounds(fit),{padding:[36,36],maxZoom:d.maxZoom||14});
};
window.ReactNativeWebView&&window.ReactNativeWebView.postMessage('ready');
</script></body></html>`
}

export function MapView({ data, label }: { data: MapData; label: string }) {
  const { c, dark } = useTheme()
  const ref = useRef<WebViewHandle>(null)
  const [ready, setReady] = useState(false)
  const source = useMemo(
    () => ({ html: html({ error: c.error, blue: c.info, primary: c.textPrimary, surface: c.surface, grey: c.grayVivid, muted: c.muted }) }),
    // The page is built once per colour scheme; data goes in through tibUpdate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dark],
  )
  const payload = JSON.stringify({ ...data, dark })

  useEffect(() => {
    if (ready) ref.current?.injectJavaScript(`window.tibUpdate(${payload});true;`)
  }, [ready, payload])

  return (
    <View style={{ flex: 1, backgroundColor: c.muted }} accessibilityLabel={label}>
      <WebView
        ref={ref}
        originWhitelist={['*']}
        source={source}
        onMessage={(e) => e.nativeEvent.data === 'ready' && setReady(true)}
        onLoadStart={() => setReady(false)}
        javaScriptEnabled
        setSupportMultipleWindows={false}
        style={{ flex: 1, backgroundColor: 'transparent' }}
      />
      {!ready && (
        <View style={{ position: 'absolute', bottom: 8, right: 8 }}>
          <Text type="supporting" color="secondary">
            Loading the map…
          </Text>
        </View>
      )}
    </View>
  )
}
