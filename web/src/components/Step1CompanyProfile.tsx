"use client";

import React from "react";
import { Check, Plus } from "lucide-react";
import { ALL_SECTORS, CompanyProfile, Sector, US_STATES } from "@/lib/types";
import { DEFAULT_CUSTOM_COMPANY, PRESET_COMPANIES } from "@/lib/presets";
import { formatShortUsd } from "@/lib/format";
import ui from "./demo/ui.module.css";
import s from "./demo/profile.module.css";

interface Step1Props {
  profile: CompanyProfile;
  onChange: (next: CompanyProfile) => void;
  onContinue: () => void;
}

type WeightKey = keyof CompanyProfile["scoringWeights"];

const WEIGHTS: { key: WeightKey; label: string; hint: string }[] = [
  { key: "eligibility", label: "Can you legally bid", hint: "State licence, prevailing wage, labour agreements, self-perform rules" },
  { key: "tradeLocation", label: "Is it your kind of work", hint: "Your trades and the states you're licensed in" },
  { key: "bondingSize", label: "Can you bond it", hint: "Bond capacity and the job sizes you like" },
  { key: "commercialSafety", label: "Will the contract hurt you", hint: "Insurance gaps, late fees, retainage, Buy America, price hold" },
];

const WEIGHT_PRESETS: { label: string; w: CompanyProfile["scoringWeights"] }[] = [
  { label: "Balanced", w: { eligibility: 30, tradeLocation: 25, bondingSize: 20, commercialSafety: 25 } },
  { label: "Safety first", w: { eligibility: 35, tradeLocation: 15, bondingSize: 15, commercialSafety: 35 } },
  { label: "Growth", w: { eligibility: 20, tradeLocation: 35, bondingSize: 25, commercialSafety: 20 } },
];

const DEMO_STATES = ["CA", "OK", "OR", "SC", "WA"];

const MONEY: { key: keyof CompanyProfile; label: string; step: number; help: string }[] = [
  { key: "singleJobBondLimitUsd", label: "Bond limit, one job", step: 250_000, help: "The largest single job your surety will bond" },
  { key: "aggregateBondLimitUsd", label: "Bond limit, all jobs", step: 500_000, help: "Total bonded work you can carry at once" },
  { key: "currentBondedWorkUsd", label: "Bonded work you have now", step: 250_000, help: "Jobs already bonded. We take it off your all-jobs limit" },
  { key: "generalLiabilityLimitUsd", label: "General liability", step: 500_000, help: "Per occurrence" },
  { key: "umbrellaLimitUsd", label: "Umbrella / excess", step: 500_000, help: "On top of general liability" },
  { key: "maxProjectSizeUsd", label: "Largest job you want", step: 250_000, help: "Your comfortable upper size" },
];

function copy(p: CompanyProfile): CompanyProfile {
  return {
    ...p,
    sectors: [...p.sectors],
    licensedStates: [...p.licensedStates],
    certifications: [...p.certifications],
    scoringWeights: { ...p.scoringWeights },
  };
}

export function Step1CompanyProfile({ profile, onChange, onContinue }: Step1Props) {
  const w = profile.scoringWeights;
  const set = (patch: Partial<CompanyProfile>) => onChange({ ...profile, ...patch });

  // Keep the four weights summing to 100 by rebalancing the other three in proportion.
  const handleWeightChange = (changedKey: WeightKey, rawNext: number) => {
    const nextVal = Math.max(5, Math.min(70, rawNext));
    const keys: WeightKey[] = ["eligibility", "tradeLocation", "bondingSize", "commercialSafety"];
    const others = keys.filter((k) => k !== changedKey);
    const remainingTarget = 100 - nextVal;
    const currentOtherSum = others.reduce((acc, k) => acc + w[k], 0);
    const updated = { ...w, [changedKey]: nextVal };
    let assigned = nextVal;
    others.forEach((k, idx) => {
      if (idx === others.length - 1) {
        updated[k] = Math.max(5, 100 - assigned);
      } else {
        const share =
          currentOtherSum > 0
            ? Math.round((w[k] / currentOtherSum) * remainingTarget)
            : Math.round(remainingTarget / others.length);
        const clamped = Math.max(5, Math.min(remainingTarget - 5 * (others.length - 1 - idx), share));
        updated[k] = clamped;
        assigned += clamped;
      }
    });
    const diff = 100 - (updated.eligibility + updated.tradeLocation + updated.bondingSize + updated.commercialSafety);
    if (diff !== 0) {
      const adjustKey = others.find((k) => updated[k] + diff >= 5) ?? changedKey;
      updated[adjustKey] += diff;
    }
    set({ scoringWeights: updated });
  };

  const toggleIn = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  const otherStates = US_STATES.filter((st) => !DEMO_STATES.includes(st.code));
  const otherSelected = profile.licensedStates.filter((c) => !DEMO_STATES.includes(c));

  return (
    <form
      className={s.page}
      onSubmit={(e) => {
        e.preventDefault();
        onContinue();
      }}
    >
      <header className={s.head}>
        <h1 className={ui.title}>Who&apos;s bidding?</h1>
        <p className={ui.lead}>
          Every bid is checked against these numbers. Start from a sample company or make your own, then change anything
          that doesn&apos;t match.
        </p>
      </header>

      <section aria-labelledby="pick-title">
        <h2 id="pick-title" className={ui.srOnly}>
          Start from a company
        </h2>
        <div className={s.presets} role="radiogroup" aria-label="Start from a company">
          {PRESET_COMPANIES.map((p) => {
            const on = profile.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={on}
                className={s.preset}
                onClick={() => onChange(copy(p))}
              >
                <span className={s.presetTick} aria-hidden="true">
                  <Check />
                </span>
                <span className={s.presetName}>{p.name}</span>
                <span className={s.presetTag}>{p.tagline}</span>
                <span className={s.presetFacts}>
                  <span>{p.licensedStates.join(" · ")}</span>
                  <span>Bonds to {formatShortUsd(p.singleJobBondLimitUsd)}</span>
                  <span>{p.laborType === "Open-Shop" ? "Open shop" : p.laborType}</span>
                </span>
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={profile.id === DEFAULT_CUSTOM_COMPANY.id}
            className={`${s.preset} ${s.presetBlank}`}
            onClick={() => onChange(copy(DEFAULT_CUSTOM_COMPANY))}
          >
            <span className={s.presetTick} aria-hidden="true">
              <Check />
            </span>
            <Plus className={s.plus} aria-hidden="true" />
            <span className={s.presetName}>My own company</span>
            <span className={s.presetTag}>Start from a blank template and fill in your numbers.</span>
          </button>
        </div>
      </section>

      <div className={s.layout}>
        <div className={s.form}>
          {/* ------------------------------------------------ work and where */}
          <fieldset className={s.group}>
            <legend className={s.legend}>What you build and where</legend>
            <div className={s.grid2}>
              <label className={ui.field}>
                <span className={ui.label}>Company name</span>
                <input
                  className={ui.input}
                  required
                  value={profile.name}
                  onChange={(e) => set({ name: e.target.value })}
                  autoComplete="organization"
                />
              </label>
              <label className={ui.field}>
                <span className={ui.label}>You bid as</span>
                <select
                  className={ui.select}
                  value={profile.role}
                  onChange={(e) => set({ role: e.target.value as CompanyProfile["role"] })}
                >
                  <option value="GC">General contractor (prime)</option>
                  <option value="Subcontractor">Specialty subcontractor</option>
                  <option value="Both">Both</option>
                </select>
              </label>
            </div>

            <div className={ui.field}>
              <span className={ui.label}>Trades you bid on</span>
              <div className={s.tiles}>
                {ALL_SECTORS.map((sector: Sector) => (
                  <label key={sector} className={s.tile}>
                    <input
                      type="checkbox"
                      checked={profile.sectors.includes(sector)}
                      onChange={() => set({ sectors: toggleIn(profile.sectors, sector) })}
                    />
                    <span>{sector}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className={ui.field}>
              <span className={ui.label}>
                States you&apos;re licensed in
                <span className={ui.labelNote}>{profile.licensedStates.length} selected</span>
              </span>
              <p className={ui.small}>The six sample bids are in these five states.</p>
              <div className={s.states}>
                {US_STATES.filter((st) => DEMO_STATES.includes(st.code)).map((st) => (
                  <StateChip
                    key={st.code}
                    code={st.code}
                    name={st.name}
                    on={profile.licensedStates.includes(st.code)}
                    onToggle={() => set({ licensedStates: toggleIn(profile.licensedStates, st.code) })}
                    big
                  />
                ))}
              </div>
              <details className={s.more} open={otherSelected.length > 0}>
                <summary>
                  Other states
                  {otherSelected.length > 0 && <span className={ui.labelNote}>{otherSelected.join(", ")}</span>}
                </summary>
                <div className={s.states}>
                  {otherStates.map((st) => (
                    <StateChip
                      key={st.code}
                      code={st.code}
                      name={st.name}
                      on={profile.licensedStates.includes(st.code)}
                      onToggle={() => set({ licensedStates: toggleIn(profile.licensedStates, st.code) })}
                    />
                  ))}
                </div>
              </details>
            </div>
          </fieldset>

          {/* ------------------------------------------------ bonding */}
          <fieldset className={s.group}>
            <legend className={s.legend}>Bonding and insurance</legend>
            <p className={ui.small}>Enter whole dollars. 3500000 is $3.5M.</p>
            <div className={s.grid3}>
              {MONEY.map((m) => {
                const v = (profile[m.key] as number | undefined) ?? 0;
                return (
                  <label key={m.key} className={ui.field}>
                    <span className={ui.label}>
                      {m.label}
                      <span className={ui.labelNote}>{formatShortUsd(v)}</span>
                    </span>
                    <input
                      className={`${ui.input} ${ui.mono}`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={m.step}
                      value={v}
                      onChange={(e) => set({ [m.key]: Math.max(0, Number(e.target.value) || 0) } as Partial<CompanyProfile>)}
                    />
                    <span className={s.help}>{m.help}</span>
                  </label>
                );
              })}
            </div>
            <details className={s.more}>
              <summary>Licence number, safety rating and other coverage</summary>
              <div className={s.grid2}>
                <label className={ui.field}>
                  <span className={ui.label}>Licence class or number</span>
                  <input
                    className={ui.input}
                    value={profile.licenseClass ?? ""}
                    placeholder="OR CCB #218405, Class A General"
                    onChange={(e) => set({ licenseClass: e.target.value })}
                  />
                </label>
                <label className={ui.field}>
                  <span className={ui.label}>Safety rating (EMR)</span>
                  <input
                    className={`${ui.input} ${ui.mono}`}
                    type="number"
                    min={0.5}
                    max={2}
                    step={0.01}
                    value={profile.emrRating ?? 0.88}
                    onChange={(e) => set({ emrRating: Number(e.target.value) || 0.88 })}
                  />
                </label>
              </div>
              <div className={s.switches}>
                <Switch
                  label="Workers' compensation"
                  checked={profile.hasWorkersComp ?? true}
                  onChange={(v) => set({ hasWorkersComp: v })}
                />
                <Switch
                  label="Commercial auto, $1M or more"
                  checked={profile.hasCommercialAuto ?? true}
                  onChange={(v) => set({ hasCommercialAuto: v })}
                />
                <Switch
                  label="Pollution liability"
                  checked={profile.hasPollutionLiability ?? false}
                  onChange={(v) => set({ hasPollutionLiability: v })}
                />
              </div>
            </details>
          </fieldset>

          {/* ------------------------------------------------ labour + risk */}
          <fieldset className={s.group}>
            <legend className={s.legend}>Labour and contract limits</legend>
            <div className={s.grid2}>
              <label className={ui.field}>
                <span className={ui.label}>Workforce</span>
                <select
                  className={ui.select}
                  value={profile.laborType}
                  onChange={(e) => set({ laborType: e.target.value as CompanyProfile["laborType"] })}
                >
                  <option value="Open-Shop">Open shop (non-union)</option>
                  <option value="Union">Union signatory</option>
                  <option value="Both">Both</option>
                </select>
              </label>
              <label className={ui.field}>
                <span className={ui.label}>
                  Most you&apos;ll self-perform
                  <span className={ui.labelNote}>{profile.maxSelfPerformPct}%</span>
                </span>
                <input
                  className={`${ui.input} ${ui.mono}`}
                  type="number"
                  min={0}
                  max={100}
                  value={profile.maxSelfPerformPct}
                  onChange={(e) => set({ maxSelfPerformPct: Number(e.target.value) })}
                />
              </label>
              <label className={ui.field}>
                <span className={ui.label}>
                  Highest late fee you&apos;ll accept
                  <span className={ui.labelNote}>per day</span>
                </span>
                <input
                  className={`${ui.input} ${ui.mono}`}
                  type="number"
                  min={0}
                  step={250}
                  value={profile.maxComfortableLDPerDayUsd}
                  onChange={(e) => set({ maxComfortableLDPerDayUsd: Number(e.target.value) })}
                />
              </label>
              <label className={ui.field}>
                <span className={ui.label}>
                  Longest you&apos;ll hold your price
                  <span className={ui.labelNote}>days</span>
                </span>
                <input
                  className={`${ui.input} ${ui.mono}`}
                  type="number"
                  min={15}
                  max={365}
                  value={profile.maxBidValidityDays}
                  onChange={(e) => set({ maxBidValidityDays: Number(e.target.value) })}
                />
              </label>
            </div>
            <div className={s.switches}>
              <Switch
                label="We handle prevailing wage and certified payroll"
                checked={profile.handlesPrevailingWage}
                onChange={(v) => set({ handlesPrevailingWage: v })}
              />
              <Switch
                label="We'll sign a project labour agreement"
                checked={profile.willingToSignPLA}
                onChange={(v) => set({ willingToSignPLA: v })}
              />
            </div>
          </fieldset>

          {/* ------------------------------------------------ weights */}
          <fieldset className={s.group}>
            <legend className={s.legend}>What matters most in the score</legend>
            <p className={ui.small}>
              The 0 to 100 fit score adds these four up. Move one and the others rebalance so they always total 100%. A
              knockout still means NO-GO, whatever the weights.
            </p>
            <div className={s.weightPresets}>
              {WEIGHT_PRESETS.map((p) => {
                const on = WEIGHTS.every((k) => w[k.key] === p.w[k.key]);
                return (
                  <button
                    key={p.label}
                    type="button"
                    className={s.weightPreset}
                    aria-pressed={on}
                    onClick={() => set({ scoringWeights: { ...p.w } })}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            <div className={s.weights}>
              {WEIGHTS.map((item) => (
                <div key={item.key} className={s.weight}>
                  <label htmlFor={`w-${item.key}`} className={s.weightLabel}>
                    <span>{item.label}</span>
                    <span className={s.weightNum}>{w[item.key]}%</span>
                  </label>
                  <span className={s.help}>{item.hint}</span>
                  <input
                    id={`w-${item.key}`}
                    type="range"
                    min={5}
                    max={70}
                    value={w[item.key]}
                    className={s.range}
                    style={{ "--p": `${((w[item.key] - 5) / 65) * 100}%` } as React.CSSProperties}
                    onChange={(e) => handleWeightChange(item.key, Number(e.target.value))}
                  />
                </div>
              ))}
            </div>
          </fieldset>
        </div>

        {/* ------------------------------------------------ live summary */}
        <aside className={s.side} aria-label="Profile summary">
          <div className={s.badge}>
            <div className={s.badgeTop}>
              <span>Checking bids as</span>
            </div>
            <div className={s.badgeBody}>
              <p className={s.badgeName}>{profile.name || "Unnamed company"}</p>
              <p className={s.badgeRole}>
                {profile.role === "GC" ? "General contractor" : profile.role === "Subcontractor" ? "Subcontractor" : "GC and sub"}
                {profile.sectors.length > 0 && <> · {profile.sectors.join(", ")}</>}
              </p>
              <div className={s.badgeStates}>
                {profile.licensedStates.length ? (
                  profile.licensedStates.map((c) => <span key={c}>{c}</span>)
                ) : (
                  <em>No states yet. Every bid will be a knockout.</em>
                )}
              </div>
              <dl className={s.badgeFacts}>
                <div>
                  <dt>Bonds one job to</dt>
                  <dd>{formatShortUsd(profile.singleJobBondLimitUsd)}</dd>
                </div>
                <div>
                  <dt>Liability + umbrella</dt>
                  <dd>
                    {formatShortUsd(profile.generalLiabilityLimitUsd)} + {formatShortUsd(profile.umbrellaLimitUsd)}
                  </dd>
                </div>
                <div>
                  <dt>Late fee limit</dt>
                  <dd>${profile.maxComfortableLDPerDayUsd.toLocaleString("en-US")}/day</dd>
                </div>
                <div>
                  <dt>Price hold limit</dt>
                  <dd>{profile.maxBidValidityDays} days</dd>
                </div>
                <div>
                  <dt>Prevailing wage</dt>
                  <dd>{profile.handlesPrevailingWage ? "Yes" : "No"}</dd>
                </div>
              </dl>
            </div>
          </div>
          <button type="submit" className={`${ui.btnYellow} ${s.continue}`}>
            Pick a bid to check
          </button>
        </aside>
      </div>
    </form>
  );
}

function StateChip({
  code,
  name,
  on,
  onToggle,
  big,
}: {
  code: string;
  name: string;
  on: boolean;
  onToggle: () => void;
  big?: boolean;
}) {
  return (
    <label className={s.state} data-big={big || undefined} title={name}>
      <input type="checkbox" checked={on} onChange={onToggle} aria-label={name} />
      <span>{code}</span>
      {big && <small>{name}</small>}
    </label>
  );
}

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={s.switch}>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className={s.switchTrack} aria-hidden="true" />
      <span>{label}</span>
    </label>
  );
}
