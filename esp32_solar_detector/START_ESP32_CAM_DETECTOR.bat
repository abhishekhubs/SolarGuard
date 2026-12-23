@echo off
cd /d "%~dp0"

set "PY_EXE="
if exist ".venv\Scripts\python.exe" set "PY_EXE=.venv\Scripts\python.exe"
if not defined PY_EXE if exist "C:\Users\abhis_qgx9rri\Desktop\dataset\.venv\Scripts\python.exe" set "PY_EXE=C:\Users\abhis_qgx9rri\Desktop\dataset\.venv\Scripts\python.exe"

if not defined PY_EXE (
    echo Creating local virtual environment...
    if exist "C:\Users\abhis_qgx9rri\.platformio\python3\python.exe" (
        "C:\Users\abhis_qgx9rri\.platformio\python3\python.exe" -m venv .venv
    ) else (
        python -m venv .venv
    )
    ".venv\Scripts\pip.exe" install -r requirements.txt
    set "PY_EXE=.venv\Scripts\python.exe"
)

echo Starting ESP32-CAM Solar Panel Defect Detector...
echo Dashboard: http://localhost:5000
"%PY_EXE%" esp32_cam_server.py --esp-ip 172.20.10.4 --mode esp_stream
pause
