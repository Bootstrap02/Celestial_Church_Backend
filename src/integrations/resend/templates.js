function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

// `content` is trusted HTML assembled in this file from escaped values only.
function layout(title, content) {
  return `<main><h1>${escapeHtml(title)}</h1>${content}</main>`;
}

function paragraph(text) {
  return `<p>${escapeHtml(text)}</p>`;
}

function link(url, label) {
  return `<p><a href="${escapeHtml(url)}">${escapeHtml(label)}</a></p>`;
}

export const emailTemplates = {
  accountInvitation: ({ invitationUrl }) => ({
    subject: 'You are invited to join the platform',
    html: layout(
      'Account invitation',
      paragraph('You have been invited to the church platform.') +
        link(invitationUrl, 'Accept the invitation'),
    ),
  }),
  passwordRecovery: ({ code, expiresInMinutes = 15 }) => ({
    subject: 'Your password reset code',
    html: layout(
      'Your password reset code',
      paragraph(
        'We received a request to reset your password. Copy this code and paste it on the website:',
      ) +
        `<p style="font-size:28px;font-weight:bold;letter-spacing:6px">${escapeHtml(code)}</p>` +
        paragraph(`The code works for ${expiresInMinutes} minutes. Do not share it with anyone.`) +
        paragraph(
          'If you did not ask for this, you can ignore this email. Your password has not changed.',
        ),
    ),
  }),
  correctionUpdate: ({ message }) => ({
    subject: 'Payment correction update',
    html: layout('Payment correction update', paragraph(message)),
  }),
  financialNotification: ({ message }) => ({
    subject: 'Financial notification',
    html: layout('Financial notification', paragraph(message)),
  }),
  paymentConfirmation: ({ reference }) => ({
    subject: 'Payment confirmation',
    html: layout('Payment confirmation', paragraph(`Payment reference: ${reference}`)),
  }),
  administrativeNotification: ({ message }) => ({
    subject: 'Administrative notification',
    html: layout('Administrative notification', paragraph(message)),
  }),
};
