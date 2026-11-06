function layout(title, content) {
  return `<main><h1>${title}</h1><p>${content}</p></main>`;
}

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

export const emailTemplates = {
  accountInvitation: ({ invitationUrl }) => ({
    subject: 'You are invited to join the platform',
    html: layout(
      'Account invitation',
      `Use this invitation link to continue: ${escapeHtml(invitationUrl)}`,
    ),
  }),
  passwordRecovery: ({ recoveryUrl }) => ({
    subject: 'Password recovery',
    html: layout(
      'Password recovery',
      `Use this recovery link to continue: ${escapeHtml(recoveryUrl)}`,
    ),
  }),
  financialNotification: ({ message }) => ({
    subject: 'Financial notification',
    html: layout('Financial notification', escapeHtml(message)),
  }),
  paymentConfirmation: ({ reference }) => ({
    subject: 'Payment confirmation',
    html: layout('Payment confirmation', `Payment reference: ${escapeHtml(reference)}`),
  }),
  administrativeNotification: ({ message }) => ({
    subject: 'Administrative notification',
    html: layout('Administrative notification', escapeHtml(message)),
  }),
};
