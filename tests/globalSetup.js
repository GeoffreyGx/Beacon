// The app pins every date to Europe/Paris whatever the device's time zone: run the tests in another one
// (far from Paris, with its own DST rules) so code that leans on the local time zone fails.
module.exports = () => {
  process.env.TZ = 'America/Los_Angeles';
};
