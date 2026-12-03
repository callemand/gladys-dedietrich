// -----------------------------------------------------------------------------
// Diagnostic tracker: remembers the last seen mode / setpoint of every climate
// zone (and the operating state of its appliance) and reports what changed
// between two dashboards.
//
// Changes made outside Gladys (De Dietrich app, room thermostat, boiler) are
// otherwise invisible in the integration logs: only the resulting setpoint
// shows up in Gladys. Logging the zone mode next to the setpoint tells, after
// the fact, whether the zone went to frost protection, a holiday/away mode, a
// manual setpoint or simply followed its schedule.
// -----------------------------------------------------------------------------

// Climate zone fields worth logging when they change.
const ZONE_FIELDS = ['zoneMode', 'setPoint', 'currentScheduleSetPoint', 'activeComfortDemand'];

// Hot-water zone fields worth logging when they change.
const DHW_FIELDS = ['dhwZoneMode', 'comfortSetPoint', 'targetSetpoint'];

// Appliance fields worth logging when they change.
const APPLIANCE_FIELDS = ['operatingMode', 'applianceOnline', 'errorStatus'];

// A change of one of these climate zone fields also logs the whole zone and
// appliance payload: the tracked fields say WHAT changed, the other fields
// (override end, holiday data...) may say WHY.
const DETAIL_TRIGGERS = ['zoneMode', 'setPoint'];

// Nested lists already covered by their own lines.
const APPLIANCE_CHILDREN = ['climateZones', 'hotWaterZones', 'solarThermals'];

function pick(source, fields) {
  const snapshot = {};
  for (const field of fields) {
    if (source[field] !== undefined) {
      snapshot[field] = source[field];
    }
  }
  return snapshot;
}

function format(snapshot) {
  return Object.entries(snapshot)
    .map(([key, value]) => `${key}=${value}`)
    .join(' ');
}

function changedKeys(previous, current) {
  const keys = new Set([...Object.keys(previous), ...Object.keys(current)]);
  return [...keys].filter((key) => previous[key] !== current[key]);
}

function withoutChildren(appliance) {
  const rest = { ...appliance };
  for (const key of APPLIANCE_CHILDREN) {
    delete rest[key];
  }
  return rest;
}

export class ZoneChangeTracker {
  constructor() {
    this._seen = new Map(); // key -> snapshot
    this._lastDashboard = null;
  }

  /**
   * Compare a dashboard with the previously observed one.
   * @param {object} dashboard the /homes/dashboard payload
   * @returns {string[]} human-readable log lines (empty when nothing changed)
   */
  observe(dashboard) {
    // The client caches the dashboard: the same object comes back for every
    // device of a poll burst, so skip it after the first look.
    if (!dashboard || dashboard === this._lastDashboard) {
      return [];
    }
    this._lastDashboard = dashboard;

    const lines = [];
    for (const appliance of dashboard.appliances || []) {
      lines.push(
        ...this.#track(
          `appliance:${appliance.applianceId}`,
          'Appliance',
          pick(appliance, APPLIANCE_FIELDS),
        ),
      );
      for (const zone of appliance.climateZones || []) {
        const label = `Climate zone "${zone.name ?? zone.climateZoneId}"`;
        const { lines: zoneLines, changed } = this.#compare(
          `climate:${zone.climateZoneId}`,
          label,
          pick(zone, ZONE_FIELDS),
        );
        lines.push(...zoneLines);
        if (!changed || changed.some((key) => DETAIL_TRIGGERS.includes(key))) {
          lines.push(
            `${label} details: zone=${JSON.stringify(zone)} appliance=${JSON.stringify(
              withoutChildren(appliance),
            )}`,
          );
        }
      }
      for (const zone of appliance.hotWaterZones || []) {
        lines.push(
          ...this.#track(
            `dhw:${zone.hotWaterZoneId}`,
            `Hot-water zone "${zone.name ?? zone.hotWaterZoneId}"`,
            pick(zone, DHW_FIELDS),
          ),
        );
      }
    }
    return lines;
  }

  #track(key, label, snapshot) {
    return this.#compare(key, label, snapshot).lines;
  }

  /**
   * @returns {{lines: string[], changed: string[]|null}} `changed` is null on
   *   the first observation, the list of changed fields otherwise
   */
  #compare(key, label, snapshot) {
    const previous = this._seen.get(key);
    this._seen.set(key, snapshot);
    if (!previous) {
      return { lines: [`${label} state: ${format(snapshot)}`], changed: null };
    }
    const changed = changedKeys(previous, snapshot);
    const description = changed
      .map((field) => `${field}: ${previous[field]} -> ${snapshot[field]}`)
      .join(', ');
    return { lines: changed.length ? [`${label} changed: ${description}`] : [], changed };
  }
}
