import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { MapContainer, TileLayer, Circle, CircleMarker, Polyline, Tooltip, Marker, useMap } from 'react-leaflet';
import { Flame, Wind, Droplets, Thermometer, Plane, Users, Activity, Play, Download, MapPin, Search } from 'lucide-react';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import 'leaflet/dist/leaflet.css';
import './index.css';

// Fix for leaflet marker icons if needed, though we primarily use SVG/Circles
import L from 'leaflet';

const API_URL = "http://localhost:8000/api";

const GLOBE_LOCATIONS = {
  LA: { name: "Los Angeles, CA", lat: 34.0522, lng: -118.2437 },
  SYD: { name: "Sydney, AUS", lat: -33.8688, lng: 151.2093 },
  ATH: { name: "Athens, GRE", lat: 37.9838, lng: 23.7275 },
  CPT: { name: "Cape Town, SA", lat: -33.9249, lng: 18.4241 },
  AMZ: { name: "Amazon Rainforest", lat: -3.4653, lng: -62.2159 },
  DEL: { name: "New Delhi, IND", lat: 28.6139, lng: 77.2090 },
  BOM: { name: "Mumbai, IND", lat: 19.0760, lng: 72.8777 },
  BAN: { name: "Bandipur National Park, IND", lat: 11.6664, lng: 76.6288 },
  SIM: { name: "Simlipal National Park, IND", lat: 21.8906, lng: 86.3779 },
  UTT: { name: "Himalayas (Uttarakhand), IND", lat: 30.0668, lng: 79.0193 }
};

// Component to dynamically recenter map
function MapController({ center }) {
  const map = useMap();
  useEffect(() => {
    map.flyTo([center.lat, center.lng], 10, { animate: true, duration: 1.5 });
  }, [center, map]);
  return null;
}

function App() {
  const [environment, setEnvironment] = useState(null);
  const [predictions, setPredictions] = useState(null);
  const [resources, setResources] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(true);
  
  // New features state
  const [mapCenter, setMapCenter] = useState(GLOBE_LOCATIONS.LA);
  const [searchQuery, setSearchQuery] = useState("");
  const [windState, setWindState] = useState({ speed: 45.0, direction: 180 });
  const [exporting, setExporting] = useState(false);
  const dashboardRef = useRef(null);

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;
    try {
      const res = await axios.get(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(searchQuery)}`);
      if (res.data && res.data.length > 0) {
        const result = res.data[0];
        setMapCenter({
          name: result.display_name.split(",")[0], // Get main place name
          lat: parseFloat(result.lat),
          lng: parseFloat(result.lon)
        });
        setSearchQuery(""); // Clear search
      } else {
        alert("Location not found. Please try a more fuzzy search terms.");
      }
    } catch (err) {
      console.error("Geocoding failed", err);
    }
  };

  // Generate localized mock data
  const generateMockData = (lat, lng) => {
    return {
      weather: { temperature: 30.0, wind_speed: 10.0, wind_direction: 180, humidity: 15 },
      hotspots: [
        { id: "fire-0", location: { lat: lat + 0.05, lng: lng + 0.05 }, intensity: "high", radius: 500 },
        { id: "fire-1", location: { lat: lat - 0.05, lng: lng - 0.07 }, intensity: "medium", radius: 300 },
        { id: "fire-2", location: { lat: lat - 0.1, lng: lng + 0.1 }, intensity: "low", radius: 200 },
      ]
    };
  };

  const generateMockResources = (lat, lng) => [
    { id: "air-0", type: "air_tanker", location: { lat: lat + 0.1, lng: lng + 0.01 }, status: "available" },
    { id: "ground-0", type: "ground_crew", location: { lat: lat, lng: lng + 0.01 }, status: "available" },
    { id: "ground-1", type: "ground_crew", location: { lat: lat - 0.05, lng: lng + 0.09 }, status: "available" }
  ];

  // Fetch dynamic location data
  useEffect(() => {
    const fetchLocationData = async () => {
      setLoading(true);
      const { lat, lng } = mapCenter;
      
      const localMockEnv = generateMockData(lat, lng);
      const localMockRes = generateMockResources(lat, lng);
      
      let liveWeather = localMockEnv.weather;
      try {
        const weatherRes = await axios.get(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current_weather=true`);
        if (weatherRes.data && weatherRes.data.current_weather) {
          liveWeather = {
            temperature: weatherRes.data.current_weather.temperature,
            wind_speed: weatherRes.data.current_weather.windspeed,
            wind_direction: weatherRes.data.current_weather.winddirection,
            humidity: 15
          };
        }
      } catch (weatherErr) {
        console.warn("Failed to fetch live weather, falling back to mock.");
      }

      // Reset predictions & assignments when jumping
      setPredictions(null);
      setAssignments([]);

      try {
        const envRes = await axios.get(`${API_URL}/environment`);
        const resRes = await axios.get(`${API_URL}/resources`);
        envRes.data.weather = liveWeather; 
        
        // Still override coordinates with local jumps
        envRes.data.hotspots = localMockEnv.hotspots;
        
        setEnvironment(envRes.data);
        setResources(localMockRes);
        setWindState({ speed: liveWeather.wind_speed, direction: liveWeather.wind_direction });
        setLoading(false);
      } catch (err) {
        const updatedMockEnv = { ...localMockEnv, weather: liveWeather };
        setEnvironment(updatedMockEnv);
        setResources(localMockRes);
        setWindState({ speed: liveWeather.wind_speed, direction: liveWeather.wind_direction });
        setLoading(false);
      }
    };
    fetchLocationData();
  }, [mapCenter]);

  const runSimulation = async () => {
    if (!environment) return;
    
    try {
      // Attempt backend call
      const predRes = await axios.post(`${API_URL}/predict`, { hotspots: environment.hotspots, hours: 12 });
      const optRes = await axios.post(`${API_URL}/optimize`, { resources: resources, hotspots: environment.hotspots });
      
      setPredictions(predRes.data.predictions);
      applyAssignments(optRes.data.assignments);
    } catch (err) {
      console.warn("Backend unavailable, running local JS fallback simulation.");
      // 1. Mock predictions
      // Angle adjusted for typical Cartesian map
      const directionRad = (windState.direction - 90) * (Math.PI / 180);
      const windSpeedFactor = windState.speed / 20;

      const localPreds = environment.hotspots.map(hs => {
        const traj = [];
        for (let hr = 1; hr <= 12; hr++) {
          const latDrift = Math.sin(directionRad) * 0.005 * windSpeedFactor * hr;
          const lngDrift = Math.cos(directionRad) * 0.005 * windSpeedFactor * hr;
          traj.push({
            hour: hr,
            center: { lat: hs.location.lat - latDrift, lng: hs.location.lng - lngDrift },
            radius: hs.radius + (100 * windSpeedFactor * hr)
          });
        }
        return { fire_id: hs.id, trajectory: traj };
      });
      setPredictions(localPreds);

      // 2. Mock assignments (simple greedy mapping)
      const ops = [];
      const pendingFires = [...environment.hotspots].sort((a,b) => a.intensity === 'high' ? -1 : 1);
      
      resources.forEach((res, i) => {
        const target = pendingFires[i % pendingFires.length];
        if (target) ops.push({ resource_id: res.id, fire_id: target.id });
      });
      
      applyAssignments(ops);
    }
  };

  const applyAssignments = (ops) => {
    setAssignments(ops);
    const assignedDict = {};
    ops.forEach(a => { assignedDict[a.resource_id] = a.fire_id; });
    
    setResources(prev => prev.map(r => ({
      ...r, 
      status: assignedDict[r.id] ? 'dispatched' : 'available',
      target_fire: assignedDict[r.id] || null
    })));
  };

  const handleExportPDF = async () => {
    if (!dashboardRef.current) return;
    setExporting(true);
    try {
      const canvas = await html2canvas(dashboardRef.current, { useCORS: true });
      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF('landscape', 'px', [canvas.width, canvas.height]);
      pdf.addImage(imgData, 'PNG', 0, 0, canvas.width, canvas.height);
      pdf.save("AI_Wildfire_Report.pdf");
    } catch (err) {
      console.error("Export failed", err);
    }
    setExporting(false);
  };


  if (loading || !environment) {
    return <div className="dashboard-container" style={{alignItems:'center', justifyContent:'center'}}>
      <div className="pulse-indicator" style={{width: 30, height: 30}}></div>
      <h2 style={{marginLeft: 10}}>Initializing Global Defense Network...</h2>
    </div>;
  }

  const { weather, hotspots } = environment;

  return (
    <div className="dashboard-container" ref={dashboardRef}>
      {/* Sidebar Dashboard */}
      <div className="sidebar">
        <div className="header-container animate-in">
          <h1 className="app-title text-gradient">
            <Flame size={28} color="#ff5e00" /> Wildfire AI
          </h1>
          <div className="live-status">
            <span className="pulse-indicator"></span> LIVE SATELLITE FEED ACTIVE
          </div>
        </div>

        {/* Global Navigator */}
        <div className="glass-card animate-in">
          <h3 style={{ display:'flex', alignItems:'center', gap:'0.5rem', marginBottom:'1rem' }}>
            <MapPin size={18} color="#ff5e00"/> GIS Search
          </h3>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <input 
              type="text" 
              placeholder="Search country, city, or zip..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
              style={{ flex: 1, padding: '0.75rem', borderRadius: '8px', background: 'var(--bg-dark)', color: 'white', border: '1px solid rgba(255,255,255,0.1)' }}
            />
            <button className="btn-primary" onClick={handleSearch} style={{ width: 'auto', padding: '0.75rem' }}>
              <Search size={18} />
            </button>
          </div>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-main)', marginTop: '0.75rem', paddingLeft: '4px' }}>
            Tracking: <span style={{ color: 'var(--accent-orange)' }}>{mapCenter.name}</span>
          </div>
        </div>

        {/* Weather Conditions */}
        <div className="glass-card animate-in delay-1">
          <h3>Regional Conditions</h3>
          <div className="stats-grid">
            <div className="stat-box">
              <Thermometer size={20} color="#ff5e00" />
              <div className="stat-value">{weather.temperature.toFixed(1)}°C</div>
              <div className="stat-label">Temperature</div>
            </div>
            <div className="stat-box">
              <Wind size={20} color="#00d2ff" />
              <div className="stat-value">{windState.speed.toFixed(1)}</div>
              <div className="stat-label">Speed (km/h)</div>
            </div>
          </div>
          
          <div style={{ marginTop: '1rem', fontSize: '0.85rem' }}>
            <label style={{ display: 'block', color: 'var(--text-muted)' }}>Dynamic Wind Speed</label>
            <input 
              type="range" min="0" max="150" value={windState.speed}
              onChange={(e) => setWindState({...windState, speed: parseFloat(e.target.value)})}
              style={{ width: '100%', accentColor: '#ff5e00', marginTop: '0.5rem' }}
            />
            
            <label style={{ display: 'block', color: 'var(--text-muted)', marginTop: '0.5rem' }}>Wind Direction ({windState.direction}°)</label>
            <input 
              type="range" min="0" max="360" value={windState.direction}
              onChange={(e) => setWindState({...windState, direction: parseInt(e.target.value)})}
              style={{ width: '100%', accentColor: '#00d2ff', marginTop: '0.5rem' }}
            />
          </div>
        </div>

        {/* Hotspots Detected */}
        <div className="glass-card animate-in delay-2">
          <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'1rem'}}>
            <h3>Active Hotspots</h3>
            <span className="badge badge-high">{hotspots.length} Detected</span>
          </div>
          {hotspots.map(hs => (
            <div key={hs.id} className="resource-item">
              <div className="resource-info">
                <div className={`resource-icon active`}><Activity size={16}/></div>
                <div>
                  <div style={{fontWeight:600}}>{hs.id.toUpperCase()}</div>
                  <div style={{fontSize:'0.75rem', color:'var(--text-muted)'}}>Radius: {hs.radius.toFixed(0)}m</div>
                </div>
              </div>
              <span className={`badge badge-${hs.intensity}`}>{hs.intensity}</span>
            </div>
          ))}
        </div>

        {/* Action Panel */}
        <div className="glass-card animate-in delay-3" style={{borderColor: 'rgba(255, 94, 0, 0.3)'}}>
          <h3 style={{marginBottom: '1rem'}}>AI Decision Engine</h3>
          <p style={{fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1rem'}}>
            Run 12-hour spatio-temporal spread prediction and optimize resource dispatch.
          </p>
          <button className="btn-primary" onClick={runSimulation} style={{ marginBottom: '10px' }}>
            <Play size={18} /> INITIALIZE RESPONSE
          </button>
          <button className="btn-primary" onClick={handleExportPDF} disabled={exporting} style={{ background: 'rgba(255, 255, 255, 0.1)', border: '1px solid rgba(255,255,255,0.2)' }}>
            <Download size={18} /> {exporting ? "EXPORTING..." : "EXPORT REPORT"}
          </button>
        </div>

        {/* Resources Allocated */}
        {assignments.length > 0 && (
          <div className="glass-card animate-in">
            <h3>Dispatched Units</h3>
            {resources.filter(r => r.status === 'dispatched').map(r => (
              <div key={r.id} className="resource-item">
                <div className="resource-info">
                  <div className="resource-icon active">
                    {r.type === 'air_tanker' ? <Plane size={16}/> : <Users size={16}/>}
                  </div>
                  <div>
                    <div style={{fontWeight:600}}>{r.id.toUpperCase()}</div>
                    <div style={{fontSize:'0.75rem', color:'var(--accent-orange)'}}>Heading to {r.target_fire}</div>
                  </div>
                </div>
                <span className="badge badge-low">EN ROUTE</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Map Section */}
      <div className="map-container">
        <MapContainer 
          center={[mapCenter.lat, mapCenter.lng]} 
          zoom={10} 
          style={{ height: '100%', width: '100%', background: '#0f1115' }}
          zoomControl={false}
        >
          <MapController center={mapCenter} />
          {/* Dark / CartoDB Dark Matter equivalent for premium feel */}
          <TileLayer
            url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
          />

          {/* Render Active Hotspots */}
          {hotspots.map((hs) => {
            const color = hs.intensity === 'high' ? '#ff1c1c' : hs.intensity === 'medium' ? '#ff5e00' : '#ffdd00';
            return (
              <Circle 
                key={hs.id}
                center={[hs.location.lat, hs.location.lng]}
                pathOptions={{ color: color, fillColor: color, fillOpacity: 0.6 }}
                radius={hs.radius}
              >
                <Tooltip direction="top" opacity={1}>
                  <strong>{hs.id.toUpperCase()}</strong><br/>
                  Severity: {hs.intensity}
                </Tooltip>
              </Circle>
            )
          })}

          {/* Render Spread Predictions */}
          {predictions && predictions.map((pred) => {
            // Draw 12 hour contours
            return pred.trajectory.map((t, idx) => (
              <Circle
                key={`${pred.fire_id}-contour-${idx}`}
                center={[t.center.lat, t.center.lng]}
                radius={t.radius}
                pathOptions={{ 
                  color: '#ff5e00', 
                  weight: 1, 
                  fillOpacity: 0.05, 
                  dashArray: '4 4' 
                }}
              />
            ));
          })}

          {/* Render Resources */}
          {resources.map((res) => {
            const isDispatched = res.status === 'dispatched';
            const color = isDispatched ? '#00d2ff' : '#a8b2c1';
            
            return (
              <CircleMarker
                key={res.id}
                center={[res.location.lat, res.location.lng]}
                radius={6}
                pathOptions={{ color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 }}
              >
                <Tooltip direction="right">
                  <strong>{res.id.toUpperCase()}</strong><br/>
                  Type: {res.type}<br/>
                  Status: {res.status}
                </Tooltip>
              </CircleMarker>
            );
          })}

          {/* Render Dispatch Lines */}
          {assignments.map(assignment => {
            const resource = resources.find(r => r.id === assignment.resource_id);
            const fire = hotspots.find(h => h.id === assignment.fire_id);
            if (resource && fire) {
              return (
                <Polyline 
                  key={`line-${resource.id}`}
                  positions={[
                    [resource.location.lat, resource.location.lng],
                    [fire.location.lat, fire.location.lng]
                  ]}
                  pathOptions={{ color: '#00d2ff', weight: 2, dashArray: '5 5' }}
                />
              )
            }
            return null;
          })}
        </MapContainer>
      </div>
    </div>
  );
}

export default App;
