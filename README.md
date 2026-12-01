# IEC Connect

## 📌 Project Overview
IEC Connect is a web-based platform designed to digitize and streamline the workflow of an Institutional Ethics Committee (IEC). It enables efficient proposal submission, reviewer management, role-based access, and decision tracking in a centralized system. The platform replaces manual processes with a secure, transparent, and efficient digital workflow.

## 🚀 Key Features
- Role-Based Access Control (RBAC)
- Proposal Submission & Tracking
- Reviewer Assignment
- Feedback & Decision System
- Secure Authentication (JWT)
- Dashboards for different roles
- Status updates & notifications

## 🧠 Core Concept: Role-Based Access Control (RBAC)
RBAC ensures that users can only access features based on their role.

### 🔑 Roles
- Admin: Manage users, assign reviewers, final decision making
- Reviewer: Review assigned proposals, provide feedback, recommend approval/rejection
- Researcher: Submit proposals, track status, respond to feedback
- Scrutiny Member: Verify documents and perform initial validation

### ⚙️ How RBAC Works
- User is assigned a role during registration
- Middleware checks role on every request
- Unauthorized access is blocked
- Protected routes ensure security

## 🏗️ Architecture
Frontend (React) ⇄ Backend (Node.js + Express) ⇄ Database (MongoDB)

## 🛠️ Tech Stack
Frontend: React.js, HTML5, CSS3, JavaScript (ES6+), Axios  
Backend: Node.js, Express.js  
Database: MongoDB  
Authentication: JSON Web Token (JWT)  
Testing: Playwright (End-to-End Testing)

## 📂 Project Structure
IEC-Connect/
│── client/          # Frontend  
│── server/          # Backend  
│── routes/          # API routes  
│── controllers/     # Business logic  
│── models/          # Database schemas  
│── middleware/      # Auth & RBAC  
│── tests/           # Playwright tests  
│── package.json  
│── README.md  

## ⚙️ Setup Instructions

### 🔹 Prerequisites
- Node.js
- MongoDB (local or Atlas)
- Git

### 🔹 Clone Project
git clone <your-repo-link>  
cd IEC-Connect  

### 🔹 Backend Setup
cd server  
npm install  

Copy `server/.env.example` to `server/.env` for local development and fill in the required values. Keep `server/.env` private; it is ignored by Git. For production, configure these values through the hosting provider's secret/environment settings.

For Gmail delivery, set `EMAIL_USER` to the sender account's full Gmail address and `EMAIL_PASS` to that account's Google App Password (not its regular sign-in password). Enable two-step verification and create the App Password through the Google account security settings. If organizational policy prevents App Passwords, use an approved SMTP relay and update the transport configuration rather than placing credentials in source.

Password recovery supports Admin, Scrutiny, and Researcher accounts. Staff destinations are looked up by role and must resolve to one account; Researcher destinations require a unique email match with the `researcher` role. Previewed addresses are masked and reset requests use generic responses. Preview requests have a separate limit of 10 per role/IP per 15 minutes, email sends 5 per role/IP, token validation 10 per IP, and password resets 5 per IP. Reset links use `APP_URL`, falling back to `ALLOWED_ORIGIN`.

Login attempts are limited independently from password recovery: by default, failed attempts are limited to 30 per IP and 5 per normalized email/IP pair per 15 minutes. Configure these with `LOGIN_RATE_LIMIT_WINDOW_MS`, `LOGIN_RATE_LIMIT_IP_MAX`, and `LOGIN_RATE_LIMIT_ACCOUNT_MAX`. Successful logins do not count toward the limits. The default counters are process-local and support a single backend instance only; production logs a warning when this mode is active. Set `RATE_LIMIT_SHARED_MONGODB=true` only after verifying every backend instance uses the same MongoDB database and its application user can create the unique and TTL indexes on `iecRateLimitCounters`. MongoDB mode uses atomic expiring counters and fails closed if the store cannot be initialized or accessed. `TRUST_PROXY_HOPS` defaults to `0`; set it only to the exact number of trusted reverse-proxy hops when direct access to the application server is restricted. Do not set it to `true`.

Access and refresh JWTs are stored only in HttpOnly cookies. The browser obtains a CSRF token from `GET /api/users/csrf-token`; Axios attaches it to state-changing requests. Configure `ALLOWED_ORIGINS` as a comma-separated exact origin allowlist (and `ALLOWED_ORIGIN` as the primary frontend origin). Production requires HTTPS origins and rejects requests that are not reported as HTTPS by Express. If a TLS-terminating proxy is used, configure `TRUST_PROXY_HOPS` to its verified hop count. `AUTH_COOKIE_SAME_SITE` defaults to `lax`; use `none` only for a confirmed cross-site frontend/API deployment, which requires production HTTPS. `ENABLE_HSTS` defaults to `false`; enable it only after confirming that the domain is always served over HTTPS. HSTS is sent only on requests Express recognizes as HTTPS, without `includeSubDomains` or preload.

The API uses Helmet security headers and a CSP that permits configured frontend origins to display PDF responses. Production deployment must provide its actual HTTPS frontend origin(s) and verified proxy-hop count; those values cannot be inferred from this repository.

### 🔐 Initial Staff Provisioning
The application has no public admin or scrutiny registration route. To provision the initial accounts, inspect the target MongoDB database and run `npm run provision:staff` from `server`. The script requests account profile details, hides password input, hashes passwords with the existing bcrypt implementation, refuses duplicate accounts, and requires explicit confirmation showing the target database and normalized emails. It uses a transaction when supported and verified rollback otherwise. Do not pass passwords as command-line arguments or commit environment files.

Run backend:
npm start  

### 🔹 Frontend Setup
cd client  
npm install  
npm run dev

## 🔐 Authentication Flow
1. User registers/logs in
2. Server sets short-lived access and refresh JWTs in HttpOnly cookies
3. Frontend sends cookies and a CSRF token with requests
4. Backend validates the access cookie and role

## 🔄 Workflow
1. Researcher submits; researcher and admin receive email and in-app notification.
2. Admin approves and forwards to SRC; assigned SRC members are notified.
3. SRC approves and returns the proposal to admin for reviewer appointment.
4. Admin assigns one or more reviewers; each selected reviewer is notified.
5. Reviewers submit individual recommendations; after all assigned reviewers respond, admin is notified to make the final decision.
6. Admin approves or rejects. Approval notifies the researcher; rejection is recorded and sent back for researcher revision and resubmission.

## 🧪 Testing
Run server tests from the `server` directory with `npm test`.
Check the client from the `client` directory with `npm run lint` and `npm run build`.

## 📍 Proposal Tracking API
- `GET /api/tracking/proposals/:id` returns the current status, timeline, reviewer progress, and final decision.
- `POST /api/tracking/proposals/:id/assign-reviewers` accepts `{ "reviewerIds": ["..."] }` from an admin after SRC approval.
- `POST /api/tracking/proposals/:id/reviews` accepts `{ "recommendation": "approve | request_revision | reject", "comments": "..." }` from an assigned reviewer.
- `POST /api/tracking/proposals/:id/final-decision` accepts `{ "decision": "approved | rejected", "reason": "..." }` from an admin after all assigned reviewers respond.

Proposal status transitions are kept in an append-only `statusHistory`. Reviewer recommendations are stored per reviewer and review cycle; resubmissions start a new cycle without deleting previous records. Email delivery requires `EMAIL_USER` and `EMAIL_PASS`; `APP_URL` or `ALLOWED_ORIGIN` configures email links. Notification and workflow writes continue if email delivery is unavailable.

## 📈 Future Scope
- AI-based proposal analysis  
- Automated reviewer recommendation  
- Email & SMS notifications  
- Advanced analytics dashboard  
- Mobile application  

## 🤝 Contributors
- Team of 4 members (Final Year Project)

## 📜 License
This project is developed for academic purposes.

## 💡 Conclusion
IEC Connect provides a scalable and secure solution for managing ethics committee workflows digitally. With RBAC and modern web technologies, it ensures efficiency, transparency, and ease of use.
