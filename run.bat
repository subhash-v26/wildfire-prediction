@echo off
echo Starting Wildfire AI System...

echo Checking/Installing Backend dependencies...
cd backend
if not exist "venv" (
    echo Creating virtual environment...
    python -m venv venv
)
call venv\Scripts\activate.bat
echo Installing requirements...
pip install -r requirements.txt

echo Starting FastAPI Backend...
start cmd /k "python -m uvicorn main:app --host 0.0.0.0 --port 8000 --reload"

echo Starting React Frontend...
cd ../frontend
if not exist "node_modules" (
    echo Installing node modules...
    npm install
)
start cmd /k "npm run dev"

echo System started successfully!
pause
