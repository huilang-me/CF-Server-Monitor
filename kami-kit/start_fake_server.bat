@echo off
cd /d "%~dp0"
python fake_kami_server.py --config responses.auto.json --port 443 --cert cert.pem --key key.pem --log server.log
pause
