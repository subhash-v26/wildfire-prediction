from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import random
import time
import pulp # Google OR-Tools alternative
import numpy as np
import copy
import math

app = FastAPI(title="Wildfire AI Spatio-Temporal System")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mocked state for our prototype
# Central coordinate for our single region map
REGION_CENTER = {"lat": 34.0522, "lng": -118.2437} # Los Angeles for example

class Location(BaseModel):
    lat: float
    lng: float

class Hotspot(BaseModel):
    id: str
    location: Location
    intensity: str # 'low', 'medium', 'high'
    radius: float # in meters roughly

class Resource(BaseModel):
    id: str
    type: str # 'air_tanker', 'ground_crew'
    location: Location
    status: str # 'available', 'dispatched'

class PredictRequest(BaseModel):
    hotspots: list[Hotspot]
    hours: int = 12

def fetch_mock_weather():
    return {
        "wind_speed": random.uniform(5, 50), # km/h
        "wind_direction": random.uniform(0, 360), # degrees
        "temperature": random.uniform(20, 45), # Celsius
        "humidity": random.uniform(10, 40) # Percentage
    }

def fetch_mock_hotspots():
    hotspots = []
    for i in range(5):
        hotspots.append(Hotspot(
            id=f"fire-{i}",
            location=Location(
                lat=REGION_CENTER["lat"] + random.uniform(-0.1, 0.1),
                lng=REGION_CENTER["lng"] + random.uniform(-0.1, 0.1)
            ),
            intensity=random.choice(["low", "medium", "high"]),
            radius=random.uniform(100, 1000)
        ))
    return hotspots

def simulate_spread(hotspot: Hotspot, hours: int, weather: dict):
    """ Cellular-style physics projection based on wind """
    direction_rad = math.radians(weather["wind_direction"])
    # Very crude spatio-temporal expansion
    speed_factor = (weather["wind_speed"] / 20.0) + (weather["temperature"] / 30.0) - (weather["humidity"] / 100.0)
    if speed_factor < 0: speed_factor = 0.1
    
    # Base spread rate per hour (in roughly degree equivalents)
    spread_rate = 0.0001 * speed_factor

    spread_contour = []
    # Project an ellipse over time
    for hr in range(1, hours + 1):
        center_drift_lat = math.cos(direction_rad) * spread_rate * hr
        center_drift_lng = math.sin(direction_rad) * spread_rate * hr
        
        radius_expansion = 0.00005 * speed_factor * hr

        projected = {
            "hour": hr,
            "center": {
                "lat": hotspot.location.lat + center_drift_lat,
                "lng": hotspot.location.lng + center_drift_lng
            },
            "radius": hotspot.radius + (radius_expansion * 111000) # roughly to meters
        }
        spread_contour.append(projected)

    return spread_contour


@app.get("/api/environment")
def get_environment():
    """ Fetch current active fires and weather for single region """
    weather = fetch_mock_weather()
    hotspots = fetch_mock_hotspots()
    return {
        "weather": weather,
        "hotspots": hotspots
    }

@app.post("/api/predict")
def predict_spread(req: PredictRequest):
    weather = fetch_mock_weather()
    predictions = []
    for hs in req.hotspots:
        predictions.append({
            "fire_id": hs.id,
            "trajectory": simulate_spread(hs, req.hours, weather)
        })

    return {
        "predictions": predictions,
        "scenario": weather
    }

@app.get("/api/resources")
def get_resources():
    resources = []
    for i in range(3):
        resources.append(Resource(
            id=f"air-{i}",
            type="air_tanker",
            location=Location(
                lat=REGION_CENTER["lat"] + random.uniform(-0.15, 0.15),
                lng=REGION_CENTER["lng"] + random.uniform(-0.15, 0.15)
            ),
            status="available"
        ))
    for i in range(5):
        resources.append(Resource(
            id=f"ground-{i}",
            type="ground_crew",
            location=Location(
                lat=REGION_CENTER["lat"] + random.uniform(-0.05, 0.05),
                lng=REGION_CENTER["lng"] + random.uniform(-0.05, 0.05)
            ),
            status="available"
        ))
    return {"resources": resources}

def haversine(lat1, lon1, lat2, lon2):
    R = 6371.0 # km
    dLat = math.radians(lat2 - lat1)
    dLon = math.radians(lon2 - lon1)
    a = math.sin(dLat / 2)**2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dLon / 2)**2
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return R * c

@app.post("/api/optimize")
def optimize_allocation(req: dict):
    # Expects resources and hotspots in dict form
    resources = req.get("resources", [])
    hotspots = req.get("hotspots", [])
    
    if not hotspots or not resources:
        return {"assignments": [], "unassigned_fires": []}

    # Setup PuLP problem
    prob = pulp.LpProblem("Wildfire_Resource_Allocation", pulp.LpMinimize)

    # Decision variables: x[r, h] is 1 if resource r is assigned to hotspot h, else 0
    alloc_vars = {}
    costs = {}

    for r in resources:
        for h in hotspots:
            var_name = f"assign_{r['id']}_{h['id']}"
            alloc_vars[(r['id'], h['id'])] = pulp.LpVariable(var_name, cat="Binary")

            # Calculate cost (travel time proxy) + severity modifier
            dist = haversine(r['location']['lat'], r['location']['lng'], h['location']['lat'], h['location']['lng'])
            
            # severity penalty reduction (we WANT to dispatch to high severity)
            # higher severity = lower cost so LP picks it
            sev_multiplier = 1.0
            if h['intensity'] == 'high': sev_multiplier = 0.2
            elif h['intensity'] == 'medium': sev_multiplier = 0.5
            
            # air tankers move faster so distance cost is lower
            speed = 100 if r['type'] == 'ground_crew' else 400
            time_cost = dist / speed
            
            costs[(r['id'], h['id'])] = time_cost * sev_multiplier

    # Objective function
    prob += pulp.lpSum(costs[(r['id'], h['id'])] * alloc_vars[(r['id'], h['id'])] for r in resources for h in hotspots)

    # Constraint: A resource can be assigned to at most 1 hotspot at a time
    for r in resources:
        prob += pulp.lpSum(alloc_vars[(r['id'], h['id'])] for h in hotspots) <= 1

    # Solve
    try:
        prob.solve(pulp.PULP_CBC_CMD(msg=0)) # msg=0 turns off logging
    except Exception as e:
        print("Solver failed:", e)

    assignments = []
    for (r_id, h_id), var in alloc_vars.items():
        if pulp.value(var) == 1.0:
            assignments.append({"resource_id": r_id, "fire_id": h_id})

    # determine unassigned fires
    assigned_fires = {a["fire_id"] for a in assignments}
    unassigned = [h["id"] for h in hotspots if h["id"] not in assigned_fires]

    return {
        "status": pulp.LpStatus[prob.status],
        "assignments": assignments,
        "unassigned_fires": unassigned
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
