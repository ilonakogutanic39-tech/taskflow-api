# TaskFlow API

Локальний URL: http://localhost:8787. Запуск із цієї папки: npm install, потім npm run dev.

| Метод | URL | Параметри / результат |
|---|---|---|
| GET | /api/health | 200: status, service |
| GET | /api/tasks | status (todo/progress/done), q (назва або опис), priority (low/medium/high), limit та offset (цілі невід’ємні); усі необов’язкові. total — кількість після фільтрації до поділу на сторінки. |
| GET | /api/tasks/1 | числовий ID; 200 з data або 404 |
| POST | /api/tasks/validate | JSON: title (1–120 символів), description (до 500), status і priority; 200 без збереження |
| GET | /api/stats | 200: total і byStatus незалежно від Pinia/IndexedDB |
| OPTIONS | /api/... | 204 для дозволеного локального origin; 403 для іншого |

POST /api/tasks/validate — приклад запиту:
```json
{"title":"  Перевірити HTTP API  ","status":"todo","priority":"high"}
```

Приклад відповіді 200:
```json
{"valid":true,"normalized":{"title":"Перевірити HTTP API","description":"","status":"todo","priority":"high"},"message":"Дані перевірено. Збереження до D1 буде в роботі № 10."}
```

GET /api/stats, відповідь 200:
```json
{"total":3,"byStatus":{"todo":1,"progress":1,"done":1}}
```

Помилки: 400 — некоректний JSON або не об’єкт; 404 — ресурс чи маршрут відсутній; 405 — метод не підтримується (заголовок Allow); 422 — помилки полів або параметрів, описані в fields. JSON-відповіді передаються з Content-Type: application/json; charset=utf-8 і Cache-Control: no-store. Дозволені джерела: http://localhost:5173 і http://127.0.0.1:5173.
