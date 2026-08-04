module.exports = {
  tenantId:process.env.tenantId,
  clientId:process.env.clientId,
  secret:process.env.secret,
  oauthServerUrl:process.env.oauthServerUrl
};

// passport.use(
//   new WebAppStrategy({
//     tenantId: "6101d379-2e7c-491c-bfcb-6b7e34bf7ae7",
//     clientId: "d7457810-6bc8-401e-94b2-3655f41531c2",
//     secret: "NGM4NjY3OGMtYjhiNy00Zjc2LWJhYmUtZGFlYjEwYzVmYmVk",
//     oauthServerUrl:
//       "https://au-syd.appid.cloud.ibm.com/oauth/v4/6101d379-2e7c-491c-bfcb-6b7e34bf7ae7",
//     redirectUri: "http://localhost:8000/appid/callback",
//   })
// );