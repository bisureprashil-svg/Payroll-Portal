// Builds ready-to-send email drafts. Nothing is sent automatically: the portal
// opens the clicking person's own email app (Outlook, Gmail, …) with the draft
// filled in, and they press Send.
//
//   submitted → employee sends to their supervisor(s) (or Payroll), CC themself
//   approved  → approver sends to the employee, CC Payroll
//   processed → Payroll sends to the employee
//   rejected  → rejecter sends to the employee, with the reason

const MAX_DETAILS = 1200; // keeps the email link short enough for every email app

function summary(req) {
  return [
    `Reference:   ${req.ref}`,
    `Request:     ${req.reason}`,
    `Company:     ${req.company}`,
    `Department:  ${req.dept}`,
    `Employee #:  ${req.employeeNo}`,
    `Employee:    ${req.employeeName}`,
    `Email:       ${req.email}`,
    `Pay period:  ${req.payPeriodLabel}`,
  ].join('\n');
}

function details(req) {
  const d = String(req.details || '');
  return d.length > MAX_DETAILS ? d.slice(0, MAX_DETAILS) + '\n[…shortened — full details are in the portal]' : d;
}

const uniq = (xs) => [...new Set(xs.filter(Boolean).map((x) => x.trim().toLowerCase()))];

/** @returns {{to:string[], cc:string[], subject:string, body:string, note:string} | null} */
export function buildDraft(event, req, settings, actor = '') {
  const portal = settings.portalUrl ? settings.portalUrl.replace(/#.*$/, '') : '';
  const supervisors = uniq((settings.supervisors || []).filter((s) => (s.depts || []).includes(req.dept)).map((s) => s.email));
  const payroll = uniq(settings.payrollEmails || []);
  const subj = (s) => `${s}: ${req.reason} – ${req.employeeName} (#${req.employeeNo}) – ${req.ref}`;
  const sign = actor ? `\n\nThank you,\n${actor}` : '\n\nThank you';

  if (event === 'submitted') {
    const to = req.requiresSupervisor && supervisors.length ? supervisors : payroll;
    return {
      to,
      cc: uniq([req.email]),
      subject: subj('Payroll update request'),
      body: `Hello,\n\nI submitted a payroll update request. Please review it${portal ? ` in the portal: ${portal}#/dashboard` : ' in the payroll portal'}.\n\n${summary(req)}\n\nDetails:\n${details(req)}\n\nThank you,\n${req.employeeName}`,
      note: to.length
        ? `Send this email to let ${req.requiresSupervisor && supervisors.length ? 'your supervisor' : 'Payroll'} know about your request.`
        : 'No supervisor or Payroll email is set up yet, so add the recipient yourself.',
    };
  }
  if (event === 'approved') {
    return {
      to: uniq([req.email]),
      cc: req.requiresSupervisor ? payroll : [],
      subject: subj('Approved'),
      body: `Hi ${req.employeeName},\n\nYour payroll update request was approved${req.requiresSupervisor ? ' and sent to Payroll for processing' : ''}.${req.approvedNote ? `\n\nNote: ${req.approvedNote}` : ''}\n\n${summary(req)}${sign}`,
      note: req.requiresSupervisor && payroll.length ? 'Payroll is copied so they know it is ready to process.' : '',
    };
  }
  if (event === 'processed') {
    return {
      to: uniq([req.email]), cc: [],
      subject: subj('Processed'),
      body: `Hi ${req.employeeName},\n\nYour payroll update request has been processed in the payroll system for ${req.payPeriodLabel}.${req.processedNote ? `\n\nNote: ${req.processedNote}` : ''}\n\n${summary(req)}${sign}`,
      note: '',
    };
  }
  if (event === 'rejected') {
    return {
      to: uniq([req.email]), cc: [],
      subject: subj('Not approved'),
      body: `Hi ${req.employeeName},\n\nYour payroll update request was not approved.\n\nReason: ${req.rejectedReason}\n\n${summary(req)}\n\nIf you have questions, please contact your supervisor or Payroll.${sign}`,
      note: '',
    };
  }
  return null;
}

const q = (params) => Object.entries(params).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

export function mailtoLink(d) {
  return `mailto:${d.to.map(encodeURIComponent).join(',')}?${q({ cc: d.cc.join(','), subject: d.subject, body: d.body })}`;
}
export function gmailLink(d) {
  return `https://mail.google.com/mail/?${q({ view: 'cm', fs: '1', to: d.to.join(','), cc: d.cc.join(','), su: d.subject, body: d.body })}`;
}
export function outlookWebLink(d) {
  return `https://outlook.office.com/mail/deeplink/compose?${q({ to: d.to.join(','), cc: d.cc.join(','), subject: d.subject, body: d.body })}`;
}
