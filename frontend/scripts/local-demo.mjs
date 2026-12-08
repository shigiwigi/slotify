import assert from "node:assert/strict";

const check = process.argv.includes("--check");
const project = check ? "demo-slotify-check" : "demo-slotify";
const authBase = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1";
const database = "http://127.0.0.1:9000";
const password = "slotify-demo-only";
const apiKey = "?key=demo-slotify-local-key";

async function authRequest(path, body, headers = {}, allowExisting = false) {
  const response = await fetch(authBase + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (allowExisting && result.error?.message === "EMAIL_EXISTS") return;
  assert.equal(response.ok, true, result.error?.message);
  return result;
}

async function demoUser(name, role) {
  const email = name + "@example.test";
  const details = { email, password, returnSecureToken: true };
  const account = await authRequest("/accounts:signUp" + apiKey, details, {}, true) ??
    await authRequest("/accounts:signInWithPassword" + apiKey, details);
  if (role) {
    await authRequest("/projects/" + project + "/accounts:update", {
      localId: account.localId,
      customAttributes: JSON.stringify({ slotifyRole: role }),
    }, { Authorization: "Bearer owner" });
  }
  return authRequest("/accounts:signInWithPassword" + apiKey, details);
}

async function db(path, account, method = "GET", body) {
  const url = new URL(database + path + ".json");
  url.searchParams.set("ns", project + "-default-rtdb");
  if (account) url.searchParams.set("auth", account.idToken);
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

const admin = await demoUser("admin", "admin");
const customer = await demoUser("customer", "customer");
const other = await demoUser("other-customer", "customer");
const device = await demoUser("device", "device");
const unassigned = await demoUser("unassigned");

if (check) {
  const expect = async (status, ...args) => {
    const result = await db(...args);
    assert.equal(result.status, status, `${args[2] || "GET"} ${args[0]}`);
    return result.data;
  };
  const bay = "/slots/top/R1";
  const command = { gate: "entry", action: "OPEN", timestamp: Date.now() };
  const booking = {
    occupied: false, reserved: true, ownerUid: customer.localId,
    plate: "DEMO-01", rfid: "A1B2C3D4", reservedAt: Date.now(), durationHours: 1,
  };
  const cancellation = { reserved: false, ownerUid: null, plate: "", rfid: "", reservedAt: 0, durationHours: 1 };
  await expect(200, "/", admin, "PUT", null);
  await expect(401, "/slots", null);
  await expect(401, "/slots", unassigned);
  await expect(401, "/commands/gateTrigger", customer, "PUT", command);
  await expect(401, "/camera", customer);
  await expect(401, "/slots", device);
  await expect(200, "/", device, "PATCH", { "slots/ground/G1/occupied": true, "slots/top/R1/occupied": false });
  await expect(200, bay, customer, "PUT", booking);
  await expect(401, bay, other, "PATCH", cancellation);
  await expect(401, bay, customer, "PATCH", { occupied: true });
  await expect(401, bay, device, "PATCH", { plate: "DEMO-02" });
  assert.equal((await expect(200, "/slots/top", device)).R1.rfid, booking.rfid);
  await expect(200, "/", device, "PATCH", { "slots/top/R1/occupied": true });
  await expect(200, bay, customer, "PATCH", cancellation);
  assert.equal((await expect(200, bay, admin)).occupied, true);
  await expect(200, "/commands/gateTrigger", admin, "PUT", command);
  assert.deepEqual((await expect(200, "/commands", device)).gateTrigger, command);
  await expect(401, "/commands/gateTrigger", device, "PUT", command);
  await expect(200, "/commands", device, "PATCH", { gateTrigger: null, buzzerTrigger: false });
  await expect(200, "/control", admin, "PUT", { buzzer: true, buzzerMode: "ON" });
  await expect(200, "/control", device, "PATCH", { buzzer: false, buzzerMode: "OFF" });
  await expect(200, "/gates/entry", device, "PATCH", { state: "CLOSED", manualOverride: false });
  await expect(200, "/rfid", device, "PATCH", { status: "GRANTED" });
  await expect(200, "/alerts/buzzer", device, "PATCH", { lastAlert: "RFID_GRANTED" });
  await expect(200, "/", admin, "PUT", null);
  console.log("Firebase rules checks passed for anonymous, unassigned, customer, admin and device access.");
} else {
  console.log("Local demo accounts: admin@example.test and customer@example.test");
  console.log("Local password: " + password);
}
