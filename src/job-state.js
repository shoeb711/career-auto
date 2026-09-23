const fs = require("fs");
const path = require("path");

const JOB_AGENT_DIR = path.resolve(
  __dirname,
  ".."
);

const STATE_PATH = path.join(
  JOB_AGENT_DIR,
  "data",
  "job-state.json"
);

function loadState() {
  if (!fs.existsSync(STATE_PATH)) {
    return {
      jobs: [],
      contacts: [],
      outreach: [],
      sent: [],
    };
  }

  return JSON.parse(
    fs.readFileSync(
      STATE_PATH,
      "utf8"
    )
  );
}

function saveState(state) {
  fs.writeFileSync(
    STATE_PATH,
    JSON.stringify(
      state,
      null,
      2
    ),
    "utf8"
  );
}

function upsertById(items, item) {
  const index = items.findIndex(
    (existing) =>
      existing.id === item.id
  );

  if (index === -1) {
    items.push(item);
  } else {
    items[index] = {
      ...items[index],
      ...item,
    };
  }

  return items;
}

function upsertJob(job) {
  const state = loadState();

  upsertById(
    state.jobs,
    job
  );

  saveState(state);

  return state;
}

function upsertContact(contact) {
  const state = loadState();

  upsertById(
    state.contacts,
    contact
  );

  saveState(state);

  return state;
}

function upsertOutreach(outreach) {
  const state = loadState();

  upsertById(
    state.outreach,
    outreach
  );

  saveState(state);

  return state;
}

function getState() {
  return loadState();
}

module.exports = {
  loadState,
  saveState,
  upsertJob,
  upsertContact,
  upsertOutreach,
  getState,
};