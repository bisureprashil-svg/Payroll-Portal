// ─────────────────────────────────────────────────────────────────────────────
//  PORTAL CONFIGURATION — the only file you need to edit before publishing.
//  Leave firebaseConfig.apiKey empty to run in DEMO MODE (data kept in this browser only).
// ─────────────────────────────────────────────────────────────────────────────

export const firebaseConfig = {
  apiKey: 'AIzaSyCqMSpXDOL0Pofmo7tUZV-lGrpkL6xwyOU',
  authDomain: 'payroll-portal-3b1b5.firebaseapp.com',
  projectId: 'payroll-portal-3b1b5',
  storageBucket: 'payroll-portal-3b1b5.firebasestorage.app',
  messagingSenderId: '459373505064',
  appId: '1:459373505064:web:dabc1a295bea01cb37a31d',
};

// Two shared Firebase Authentication users (create them in Firebase console →
// Authentication → Users). Firebase needs passwords of 6+ characters, so the
// portal adds PASSWORD_SUFFIX to what people type:
//   Dashboard password "2027"  → Firebase password "2027" + suffix
//   Admin password     "1996"  → Firebase password "1996" + suffix
export const AUTH = {
  staffEmail: 'dashboard@payroll-portal.app',
  adminEmail: 'admin@payroll-portal.app',
  passwordSuffix: '-payroll',
};

// Demo-mode passwords (only used when Firebase is not configured).
export const DEMO_PASSWORDS = { staff: '2027', admin: '1996' };

// Emails: nothing is sent automatically. After Submit / Approve / Process /
// Reject the portal opens the person's own email app (Outlook, Gmail, …) with
// the email filled in, and they press Send.

export const COMPANY_LOGOS = [
  { src: 'assets/euro-asia-logo.png', name: 'Euro Asia' },
  { src: 'assets/ktl-logo.png', name: 'KTL' },
];
