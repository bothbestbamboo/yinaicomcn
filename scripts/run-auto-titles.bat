@echo off
chcp 65001 >nul
cd /d "D:\网站yinaicomcn"
echo [%date% %time%] 启动自动补标题任务 (yinai.com.cn)... >> scripts\auto-titles.log
node scripts\auto-titles.mjs >> scripts\auto-titles.log 2>&1
echo [%date% %time%] 任务结束，退出码: %errorlevel% >> scripts\auto-titles.log
