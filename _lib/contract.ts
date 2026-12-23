// Backend "contract" checks the Zod schema cannot express: a blueprint can be
// structurally valid yet name a template, icon, or version range that the
// install pipeline can't honour. These checks fail fast in CI instead of at
// sync time (where a bad row is silently disabled) or at install time (on a
// real machine).
//
// The template allowlists are hand-maintained mirrors of the backend. Keep them
// in sync when the backend adds a template. Sources of truth:
//   - cloud-init:    hexos-platform  packages/backend/src/lib/cloudInitSeed.ts   (USER_DATA_TEMPLATES)
//   - answer-file:   hexos-platform  packages/backend/src/lib/autounattend.ts    (ANSWER_FILE_TEMPLATES)
//   - installer-iso: hexos-platform  packages/backend/src/lib/installerSeed.ts   (INSTALLER_SEED_TEMPLATES)

import { blueprintShareLocations, sourceDigests, type VMBlueprint } from "./vm-blueprint.schema";
import type { VMApp } from "./vm-app.schema";
import { parseVMHooks, parseVMWidgets } from "./vm-surfaces";

// A backend that requires sha256 on every source rejects a sha512-only
// document at sync time, which sets validationError and silently disables the
// row. Gating such blueprints behind ">=" this version would keep them hidden
// on those servers instead of broken on them.
//
// Deliberately empty, and not a TODO: digest-algorithm support landed in the
// same unreleased change as VM provisioning itself, so no deployed backend can
// sync this catalog without understanding sha512 — there is no window to gate.
// Set it only if the two ever diverge (a backend shipping blueprint sync but
// not sha512), which would be a regression, not a rollout.
export const MIN_SHA512_TRUENAS_VERSION = "";

// The UEFI firmware in TrueNAS 25.10 hangs before boot when a VM has 512 MB on a
// CPU with 48-bit physical addresses; 768 MB was tested with a full install. This
// bounds the minimum because a box short on memory can be given as little as that.
export const MIN_UEFI_MEMORY_MB = 768;

export const KNOWN_CLOUD_INIT_TEMPLATES = new Set(["linux-default"]);

// First-boot profiles the backend ships for image-strategy blueprints (see
// the platform's lib/vmFirstBoot.ts). Named by the blueprint, shipped by the
// backend, and an unknown name fails the install loudly rather than booting a
// guest that was promised configuration it never got — so it is checked here
// instead, where a PR can see it.
export const KNOWN_FIRST_BOOT_PROFILES = new Set(["openwrt-lan-dhcp", "plex-appliance"]);

// Machine-config templates, and the delivery mechanism each one requires. A
// mismatch is silent at runtime: the guest simply never sees the document and
// boots unconfigured, so it is checked here rather than left to an install test.
export const KNOWN_MACHINE_CONFIG_TEMPLATES = new Map<string, "fw-cfg" | "config-drive">([
  // Every template delivers by config-drive, including the two Ignition guests.
  // fw-cfg works on every train (verified — see machine-config-strategy.md) but
  // the document would ride in the QEMU command line, where a phone-home token
  // is visible in `ps` and cannot be scrubbed after install: command_line_args
  // is persisted and re-rendered into the domain XML on every boot. Ignition
  // reads a config drive only on the 'openstack' platform, so both blueprints
  // pin the openstack image variant rather than the qemu one.
  //
  // talos-nocloud is NOT here yet: a Talos node rejects a partial machine
  // config, and a complete one carries the cluster's PKI (Talos API / etcd /
  // Kubernetes CAs plus the bootstrap token). Who generates and holds that key
  // is an open decision, so no template exists in hexos-platform and this
  // allowlist must not pretend otherwise — talos.json stays in _pending/.
  ["fcos-ignition", "config-drive"],
  ["flatcar-ignition", "config-drive"],
]);
export const KNOWN_ANSWER_FILE_TEMPLATES = new Set(["win11-pro", "win10-pro"]);
export const KNOWN_INSTALLER_SEED_TEMPLATES = new Set([
  "nixos-minimal",
  "ubuntu-desktop-autoinstall",
  "fedora-workstation-kickstart",
  "fedora-kde-kickstart",
  "opensuse-agama-profile",
  "bazzite-kickstart",
  "mint-preseed",
  "zorin-preseed",
  "pop-live-exec",
  "omarchy-autoinstall",
  "cachyos-headless",
  "fygoos-initrd-exec",
  "steamos-repair",
]);

// Installer-image templates are installer-seed templates that additionally
// name the guest's fixed built-in account and drive the powerOffForMediaEject
// flow — only these may ride the installer-image strategy.
export const KNOWN_INSTALLER_IMAGE_TEMPLATES = new Set(["steamos-repair"]);
// The category vocabulary is enforced HERE (CI error) rather than as an enum in
// the schema: sync re-validates stored documents against the schema, so a hard
// enum would auto-hide blueprints whenever the catalog adds a category before
// the platform deploys. The UI groups these; unknown slugs land in "Other".
export const KNOWN_CATEGORIES = new Set(["server", "desktop", "appliance"]);

// Mirror of HEXOS_VM_CAPABILITIES in the platform's vm-blueprints.ts — the
// install-pipeline capabilities shipped backends can declare support for —
// plus `vmHooks`, which the box reports at runtime while its setup-hooks gate
// is open rather than compiling in, so a blueprint whose setup is not optional
// can ask for a box that will run it. Extend ONLY after the platform change
// ships (same rule as the template allowlists): a capability listed here
// before it exists upstream turns the check into a rubber stamp. Values are
// exact-match (no case folding) — the backend compares them verbatim.
export const KNOWN_VM_CAPABILITIES = new Set([
  "nixosInstaller",
  "firstBoot",
  "appInstall",
  "virtioSeed",
  "isoDownload",
  "additionalMedia",
  "plexAppliance",
  "firstBootDefaultMedia",
  "firstBootShareAccount",
  "vmHooks",
  "omarchyKernel",
]);

/** The capability a first-boot profile stands on, where the profile is not part of every first-boot backend. */
const PROFILE_CAPABILITIES: Record<string, readonly string[]> = { "plex-appliance": ["plexAppliance"] };
/** The profiles that mount shares (the platform's own list); the platform refuses shares on any other profile. */
const SHARE_PROFILES: ReadonlySet<string> = new Set(["plex-appliance"]);
/** The profiles that can take their shares over virtiofs (the platform's own list); any other falls back to SMB. */
const VIRTIOFS_PROFILES: ReadonlySet<string> = new Set(["plex-appliance"]);
/** The most folders the platform hands one VM over virtiofs (its VIRTIOFS_MAX_SHARES); more fall back to SMB. */
const VIRTIOFS_MAX_SHARES = 7;

// Passthrough class vocabulary, enforced here for the same reason as
// KNOWN_CATEGORIES: the schema leaves `guest.passthrough` an open slug array so
// a catalog naming a class before the platform deploys is ignored rather than
// validation-hidden. The platform's blueprintPassthroughClasses drops unknown
// names, so a typo here silently withholds a picker — hence a CI error.
export const KNOWN_PASSTHROUGH_CLASSES = new Set(["gpu", "usb", "usb-controller"]);

// App grouping vocabulary, enforced here for the same reason as
// KNOWN_CATEGORIES: the schema leaves `category` an open slug so a catalog that
// adds a group before the platform deploys buckets under "Other" rather than
// validation-hiding every app in it. Extend deliberately — a typo'd slug is a
// silently mis-grouped app, and the picker's section order is authored against
// this list.
export const KNOWN_APP_CATEGORIES = new Set([
  "browsers",
  "messaging",
  "media",
  "gaming",
  "graphics",
  "documents",
  "developer",
  "utilities",
]);

// Recommended apps arrive pre-checked, so the set is what a user who clicks
// straight through actually installs. A ceiling rather than a rule of thumb:
// past this the "just continue" path stops being a sensible default and starts
// being a surprise download.
export const MAX_RECOMMENDED_APPS = 6;

// How many screenshots the detail-sheet gallery actually renders (the UI's
// ScreenshotViewer is handed a 5-item slice). Extra images cost repo size and
// are never seen.
export const SCREENSHOTS_SHOWN = 5;

// Mirrored icons live under _icons/ and are told apart from legacy
// frontend-bundled icon KEYS ("vms/ubuntu") by carrying an image extension —
// the exact gate the platform sync uses to decide what to resolve into a URL.
export const MIRRORED_ICON_FILE = /\.(svg|png|webp)$/i;

// parseRange (shared/eshtek/versions.ts) only reads tokens that start with a
// comparison operator; a range with none is silently "always in range".
const VERSION_RANGE_OP = /(?:^|\s)(?:>=|<=|>|<)\s*\d/;
// Common /proc/cpuinfo flag names worth gating on (the x86-64-v2/v3/v4
// microarchitecture levels plus frequent extras). A typo'd flag passes the
// schema but hides the blueprint on EVERY host, so unknown names warn rather
// than error — new flag names do appear as kernels evolve.
const KNOWN_CPU_FLAGS = new Set([
  // x86-64-v2
  "cx16", "lahf_lm", "popcnt", "sse4_1", "sse4_2", "ssse3",
  // x86-64-v3
  "abm", "avx", "avx2", "bmi1", "bmi2", "f16c", "fma", "movbe", "xsave",
  // x86-64-v4
  "avx512bw", "avx512cd", "avx512dq", "avx512f", "avx512vl",
  // frequent extras
  "adx", "aes", "pclmulqdq", "pdpe1gb", "rdrand", "rdseed", "sha_ni", "sse2", "sse3", "svm", "vmx",
]);
// Legacy icon keys resolve like VMIcons ("vms/<slug>") against artwork bundled
// with the frontend; the mirrored form (MIRRORED_ICON_FILE) is preferred.
const LEGACY_ICON_KEY = /^vms\/[a-z0-9][a-z0-9-]*$/;
// A releasesUrl ending in an image/ISO/manifest filename is almost always the
// pinned artifact pasted twice, which defeats the point of the field.
const RELEASE_ARTIFACT = /\.(iso|img|qcow2|raw|vhd|vhdx|vmdk|xz|gz|bz2|zst|sha\d+|asc|sig)$/i;

/** Numeric-dot compare, e.g. "25.04.2.6" vs "25.10". Missing components read as 0. */
function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/** The version in the range's lower bound (">=25.04.2.6" -> "25.04.2.6"), or null. */
function lowerBound(range: string | undefined): string | null {
  const match = range?.match(/>=\s*([\d.]+)/);
  return match ? match[1] : null;
}

export interface ContractResult {
  errors: string[];
  warnings: string[];
}

/** A script a blueprint's surface declarations name, as authored: a `.ts` or `.js` path from the catalog root, by convention in the blueprint's own folder. */
export interface DeclaredScript {
  kind: "hook" | "widget";
  id: string;
  script: string;
  /** A required setup hook: the sync withholds the whole blueprint when its script is missing or fails the lint. */
  required: boolean;
}

/**
 * The scripts a blueprint declares, read the way the sync reads them (the
 * authoring form, where each declaration names `script`). Declarations the
 * parser drops name nothing here; their errors come from `checkContract`.
 */
export function declaredScripts(bp: VMBlueprint): DeclaredScript[] {
  const scripts: DeclaredScript[] = [];
  const hooks = parseVMHooks(bp, { form: "authoring" }).hooks;
  for (const hook of hooks) {
    if (hook.script) {
      scripts.push({
        kind: "hook",
        id: hook.id,
        script: hook.script,
        required: hook.events.includes("onAfterReady") && !hook.optional,
      });
    }
  }
  // Widgets are parsed against the hooks: a button naming an unknown verb is dropped.
  for (const widget of parseVMWidgets(bp, { form: "authoring", hooks }).widgets) {
    if (widget.script) scripts.push({ kind: "widget", id: widget.id, script: widget.script, required: false });
  }
  return scripts;
}

export function checkContract(bp: VMBlueprint, filename: string): ContractResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // NB: the sync keys rows by the `id` FIELD, not the filename (the filename is
  // only used to fetch the file), so they legitimately differ — e.g. haos lives
  // in home-assistant-os.json. We only nudge when they diverge.
  const stem = filename.replace(/\.json$/, "");
  if (bp.id !== stem) {
    warnings.push(`id "${bp.id}" differs from the filename stem "${stem}" — allowed, but keeping them equal is the convention`);
  }

  if (bp.guest.firmware === "UEFI" && bp.resources.minMemoryMb < MIN_UEFI_MEMORY_MB) {
    errors.push(
      `resources.minMemoryMb is ${bp.resources.minMemoryMb}, below ${MIN_UEFI_MEMORY_MB} — the UEFI firmware in TrueNAS 25.10 can hang before boot on a VM that small`,
    );
  }

  const p = bp.provisioning;
  if (p.strategy === "cloud-init" && !KNOWN_CLOUD_INIT_TEMPLATES.has(p.cloudInit.userDataTemplate)) {
    errors.push(
      `unknown cloud-init template "${p.cloudInit.userDataTemplate}" — the backend ships only: ${[...KNOWN_CLOUD_INIT_TEMPLATES].join(", ")}`,
    );
  }
  if (p.strategy === "image" && p.firstBoot && !KNOWN_FIRST_BOOT_PROFILES.has(p.firstBoot.profile)) {
    errors.push(
      `unknown first-boot profile "${p.firstBoot.profile}" — the backend ships only: ${[...KNOWN_FIRST_BOOT_PROFILES].join(", ")}`,
    );
  }
  if (p.strategy === "answer-file") {
    if (!KNOWN_ANSWER_FILE_TEMPLATES.has(p.answerFile.template)) {
      errors.push(
        `unknown answer-file template "${p.answerFile.template}" — the backend ships only: ${[...KNOWN_ANSWER_FILE_TEMPLATES].join(", ")}`,
      );
    }
    for (const m of p.extraMedia) {
      if (!m.sha256 && !m.sha512) {
        warnings.push(`extraMedia "${m.id}" has no sha256 or sha512 — the ISO will be attached without integrity verification`);
      }
    }
  }
  if (p.strategy === "machine-config") {
    const expected = KNOWN_MACHINE_CONFIG_TEMPLATES.get(p.machineConfig.template);
    if (!expected) {
      errors.push(
        `unknown machineConfig.template "${p.machineConfig.template}" — the backend only renders: ${[...KNOWN_MACHINE_CONFIG_TEMPLATES.keys()].sort().join(", ")}`,
      );
    } else if (expected !== p.machineConfig.delivery) {
      errors.push(
        `machineConfig.template "${p.machineConfig.template}" requires delivery "${expected}", not "${p.machineConfig.delivery}" — the wrong mechanism fails silently and the guest boots unconfigured`,
      );
    }
  }

  if (p.strategy === "installer-iso" && !KNOWN_INSTALLER_SEED_TEMPLATES.has(p.seed.template)) {
    errors.push(
      `unknown installer-seed template "${p.seed.template}" — the backend ships only: ${[...KNOWN_INSTALLER_SEED_TEMPLATES].join(", ")}`,
    );
  }
  if (p.strategy === "installer-image" && !KNOWN_INSTALLER_IMAGE_TEMPLATES.has(p.seed.template)) {
    errors.push(
      `unknown installer-image template "${p.seed.template}" — the backend ships only: ${[...KNOWN_INSTALLER_IMAGE_TEMPLATES].join(", ")}`,
    );
  }

  // Digest gate. The schema already guarantees at least one digest is present
  // and well-formed; what it cannot express is that sha512-only documents need
  // a backend new enough to understand them.
  if (p.strategy !== "answer-file" && MIN_SHA512_TRUENAS_VERSION) {
    const digests = sourceDigests(p.source);
    const sha512Only = digests.length === 1 && digests[0].algorithm === "sha512";
    if (sha512Only) {
      const gate = lowerBound(bp.truenasVersion);
      if (!gate) {
        errors.push(
          `source carries only a sha512 but truenasVersion has no ">=" lower bound — older backends reject the document at sync time and auto-disable it; gate it with ">=${MIN_SHA512_TRUENAS_VERSION}"`,
        );
      } else if (compareVersions(gate, MIN_SHA512_TRUENAS_VERSION) < 0) {
        errors.push(
          `source carries only a sha512 but truenasVersion allows ${gate}, older than ${MIN_SHA512_TRUENAS_VERSION} (first release with digest-algorithm support) — raise the lower bound`,
        );
      }
    }
  }

  // Every blueprint says where its next version comes from. The schema leaves
  // releasesUrl optional (admin-authored rows and older documents predate it);
  // the catalog requires it, because the alternative is the next person bumping
  // this file guessing at a URL — the exact path that produces `-latest` links
  // and invented digests.
  if (!p.source.releasesUrl) {
    errors.push(
      `source.releasesUrl is missing — name the page that lists this project's releases and their published digests (a directory index if there is one, otherwise the releases page)`,
    );
  } else if (RELEASE_ARTIFACT.test(p.source.releasesUrl)) {
    warnings.push(
      `source.releasesUrl "${p.source.releasesUrl}" points at a file rather than a page — it should be the listing you read to discover a NEWER version, not the artifact this blueprint already pins`,
    );
  }

  // The app runtime has to match what the guest actually is: a Windows
  // blueprint declaring flatpak (or a Linux one declaring winget) offers the
  // user a picker whose every pick then fails in the guest. The strategy is
  // the honest discriminator — answer-file IS Windows.
  if (bp.apps) {
    const expected = p.strategy === "answer-file" ? "winget" : "flatpak";
    if (bp.apps.runtime !== expected) {
      errors.push(
        `apps.runtime is "${bp.apps.runtime}" but this blueprint's provisioning strategy (${p.strategy}) means the guest is ${expected === "winget" ? "Windows" : "Linux"} — every app pick would fail in the guest`,
      );
    }
    if (bp.category !== "desktop") {
      warnings.push(
        `apps.runtime is set on a "${bp.category ?? "(none)"}" blueprint — offering apps only makes sense where there is a desktop to put them on`,
      );
    }
  } else if (bp.category === "desktop") {
    // The inverse: a desktop that forgot to opt in. Not an error — a desktop
    // may deliberately offer no apps — but silent omission is the likelier
    // cause, and it costs the user the whole step with nothing to show why.
    warnings.push(
      `no apps.runtime on a desktop blueprint — it will offer no apps at all; set "winget" (Windows) or "flatpak" (Linux), or leave it off deliberately`,
    );
  }

  if (bp.category && !KNOWN_CATEGORIES.has(bp.category)) {
    errors.push(
      `unknown category "${bp.category}" — allowed values: ${[...KNOWN_CATEGORIES].join(", ")} (extend KNOWN_CATEGORIES deliberately when adding one)`,
    );
  }

  // Passthrough declarations, cross-checked against category. These decide what
  // the install dialog PROMOTES, not what the install permits, so a wrong value
  // costs a click — but withholding is deliberate editorial fact (a headless
  // server offered a GPU invites blacking out the host console for nothing),
  // so the cross-checks keep the declarations honest.
  const passthrough = new Set(bp.guest?.passthrough ?? []);
  for (const name of passthrough) {
    if (!KNOWN_PASSTHROUGH_CLASSES.has(name)) {
      errors.push(
        `unknown passthrough class "${name}" — allowed values: ${[...KNOWN_PASSTHROUGH_CLASSES].join(", ")} (the platform ignores unknown names, so this silently withholds a picker)`,
      );
    }
  }
  if (bp.guest?.gpuPassthrough || bp.guest?.usbPassthrough) {
    warnings.push(
      `legacy gpuPassthrough/usbPassthrough boolean — declare the class in guest.passthrough instead (the booleans still work but are deprecated)`,
    );
  }
  if (bp.category === "server" && passthrough.size > 0) {
    errors.push(
      `guest.passthrough on a "server" blueprint — a headless guest has nothing to drive a GPU or USB picker with; drop the declaration or reclassify the blueprint`,
    );
  }
  if (bp.category === "desktop" && !passthrough.has("gpu")) {
    // Not an error — a desktop may deliberately withhold the GPU — but silent
    // omission is the likelier cause, same reasoning as the apps.runtime nudge.
    warnings.push(
      `no "gpu" in guest.passthrough on a desktop blueprint — its install dialog will never offer GPU passthrough; declare it or withhold deliberately`,
    );
  }

  // Surface declarations (setup hooks, widgets) are parsed here exactly as the
  // sync parses them in the authoring form, so every rule the parser reports
  // (an unsupported schema version, a hook with no port, a consent object on a
  // user-fired verb, a script path that is absolute or climbs with "..") fails the PR rather than
  // the sync, where a dropped declaration is only a logged error and a
  // withheld blueprint keeps its last good document. A blueprint that declares
  // no surfaces has nothing to report.
  const surfaceHooks = parseVMHooks(bp, { form: "authoring" });
  for (const error of surfaceHooks.errors) errors.push(`hooks: ${error}`);
  for (const error of parseVMWidgets(bp, { form: "authoring", hooks: surfaceHooks.hooks }).errors) errors.push(`widgets: ${error}`);

  // Capability declarations are a closed vocabulary this repo controls, unlike
  // cpuFeatures' open kernel-flag namespace — an unknown value is either a typo
  // (hides the blueprint on every up-to-date host) or a capability that hasn't
  // shipped upstream yet, and both are errors.
  for (const capability of bp.requiredCapabilities ?? []) {
    if (!KNOWN_VM_CAPABILITIES.has(capability)) {
      errors.push(
        `requiredCapabilities value "${capability}" isn't a shipped capability — allowed values: ${[...KNOWN_VM_CAPABILITIES].join(", ")} (extend KNOWN_VM_CAPABILITIES only after the platform change ships)`,
      );
    }
  }
  // The declaration is the whole point of the gate: a blueprint using
  // first-boot injection without declaring it installs "successfully" on
  // backends that predate the feature — for OpenWRT that means booting a live
  // DHCP server at 192.168.1.1 on the user's LAN.
  const usesFirstBoot = p.strategy === "image" && p.firstBoot !== undefined;
  const declaresFirstBoot = (bp.requiredCapabilities ?? []).includes("firstBoot");
  if (usesFirstBoot && !declaresFirstBoot) {
    errors.push(
      `provisioning.firstBoot is set but requiredCapabilities doesn't declare "firstBoot" — backends without first-boot support would install this blueprint silently unconfigured`,
    );
  } else if (!usesFirstBoot && declaresFirstBoot) {
    warnings.push(
      `requiredCapabilities declares "firstBoot" but provisioning has no firstBoot profile — harmless over-gating that hides the blueprint from hosts that could run it`,
    );
  }
  // A profile, or a first-boot field, that only some backends implement must
  // be declared as a capability too, or an older backend installs the guest
  // unconfigured while the document says it is configured.
  if (p.strategy === "image" && p.firstBoot) {
    // The list of HexOS locations replaced the flag that always meant the six media folders.
    if (p.firstBoot.mediaShare !== undefined) {
      errors.push(
        'firstBoot.mediaShare is superseded: list the HexOS locations the guest mounts in firstBoot.shares (the six media folders are ["Media", "Movies", "Shows", "Music", "Photos", "Videos"])',
      );
    }
    if (blueprintShareLocations(p).length > 0 && !SHARE_PROFILES.has(p.firstBoot.profile)) {
      errors.push(
        `firstBoot.shares is honoured only by a profile that mounts shares (${[...SHARE_PROFILES].join(", ")}); the platform refuses the "${p.firstBoot.profile}" profile with shares`,
      );
    }
    // The install creates the SMB account the guest reads the folders as, under the name the
    // blueprint gives it (the schema checks its shape). Without one the platform falls back on a
    // generic name, so every share-mounting appliance would share it.
    if (blueprintShareLocations(p).length > 0 && !p.firstBoot.shareAccount) {
      errors.push(
        "a first boot that mounts shares needs firstBoot.shareAccount: the name of the SMB account the install creates for the VM (lowercase letters and digits, e.g. \"plexvm\")",
      );
    }
    // The transport is how the listed shares reach the guest, so without a list it carries nothing; a
    // profile the platform cannot hand virtiofs folders to would quietly mount over SMB instead.
    if (p.firstBoot.shareTransport !== undefined && blueprintShareLocations(p).length === 0) {
      errors.push("firstBoot.shareTransport applies to the shares the first boot mounts: list them in firstBoot.shares, or drop it");
    }
    if (p.firstBoot.shareTransport === "virtiofs" && !VIRTIOFS_PROFILES.has(p.firstBoot.profile)) {
      errors.push(
        `firstBoot.shareTransport "virtiofs" is honored only by ${[...VIRTIOFS_PROFILES].join(", ")}; the "${p.firstBoot.profile}" profile would mount over SMB`,
      );
    }
    if (p.firstBoot.shareTransport === "virtiofs" && blueprintShareLocations(p).length > VIRTIOFS_MAX_SHARES) {
      errors.push(
        `firstBoot.shareTransport "virtiofs" takes at most ${VIRTIOFS_MAX_SHARES} shares (one QEMU device each); with more the platform mounts over SMB`,
      );
    }
    // The access is what the account gets on the listed shares, so without a list it grants nothing.
    if (p.firstBoot.shareAccess !== undefined && blueprintShareLocations(p).length === 0) {
      errors.push("firstBoot.shareAccess applies to the shares the first boot mounts: list them in firstBoot.shares, or drop it");
    }
    const declared = new Set(bp.requiredCapabilities ?? []);
    const unconfigured = "a backend without it would install this blueprint silently unconfigured";
    for (const [needed, why, consequence] of [
      ...(PROFILE_CAPABILITIES[p.firstBoot.profile] ?? []).map(
        (capability) => [capability, `the "${p.firstBoot?.profile}" profile`, unconfigured] as const,
      ),
      // The platform that reads firstBoot.shares is the one that creates the share account; an older
      // one drops the list and still asks for a credential pair the deck no longer sends.
      ...(blueprintShareLocations(p).length > 0
        ? [
            [
              "firstBootShareAccount",
              "firstBoot.shares",
              "a backend without it ignores the list and demands a credential pair the deck no longer sends, so it refuses every install",
            ] as const,
          ]
        : []),
    ]) {
      if (!declared.has(needed)) {
        errors.push(`${why} needs requiredCapabilities to declare "${needed}": ${consequence}`);
      }
    }
  }

  for (const flag of bp.cpuFeatures ?? []) {
    if (!KNOWN_CPU_FLAGS.has(flag.toLowerCase())) {
      warnings.push(
        `cpuFeatures flag "${flag}" isn't a commonly known /proc/cpuinfo flag — double-check the spelling (a typo'd flag hides the blueprint on every host)`,
      );
    }
  }

  if (!bp.truenasVersion) {
    warnings.push(
      `no truenasVersion — the blueprint is offered on every TrueNAS release, including ones the VM feature doesn't support; every shipped blueprint gates with ">=25.04.2.6", so omit it only deliberately`,
    );
  } else if (!VERSION_RANGE_OP.test(bp.truenasVersion)) {
    warnings.push(
      `truenasVersion "${bp.truenasVersion}" has no comparison operator (>=, >, <=, <) — it will be treated as no version gate at all`,
    );
  }

  // Screenshots ship IN this repo and the sync resolves them against the
  // branch's raw-GitHub base, so a path that leaves the repo resolves to
  // something outside the catalog — reject it here rather than serving it.
  // Absolute URLs stay legal (the schema accepts the resolved form), but a
  // catalog file authoring one means the image is not mirrored after all.
  for (const shot of bp.screenshots) {
    if (/^https?:\/\//.test(shot)) {
      warnings.push(
        `screenshot "${shot}" is an absolute URL — catalog files carry repo-relative paths so the image is mirrored here and cannot rot upstream`,
      );
    } else if (shot.startsWith("/") || shot.split("/").includes("..")) {
      errors.push(`screenshot "${shot}" must be a path relative to the repo root, with no "/" prefix and no ".." segments`);
    }
  }
  if (bp.screenshots.length === 0) {
    warnings.push(`no screenshots — the detail sheet renders without a gallery`);
  } else if (bp.screenshots.length > SCREENSHOTS_SHOWN) {
    warnings.push(
      `${bp.screenshots.length} screenshots, but the detail sheet gallery shows the first ${SCREENSHOTS_SHOWN} — the rest are dead weight in the repo`,
    );
  }

  // Icons ride in this repo too (under _icons/), resolved by the same sync. A
  // legacy frontend icon key stays legal — VMs installed before icons moved
  // here persisted those keys — but a NEW blueprint authored with one only
  // renders once the platform bundles that artwork, which is the coupling the
  // mirrored form exists to break.
  if (!bp.icon) {
    warnings.push(`no icon — catalog cards render the generic custom tile`);
  } else if (/^https?:\/\//.test(bp.icon)) {
    warnings.push(
      `icon "${bp.icon}" is an absolute URL — catalog files carry repo-relative paths so the icon is mirrored here and cannot rot upstream`,
    );
  } else if (!MIRRORED_ICON_FILE.test(bp.icon)) {
    warnings.push(
      LEGACY_ICON_KEY.test(bp.icon)
        ? `icon "${bp.icon}" is a legacy frontend icon key — it only renders if the platform already bundles that artwork; prefer mirroring an svg under _icons/`
        : `icon "${bp.icon}" is neither a mirrored asset path (_icons/<name>.svg) nor a legacy "vms/<slug>" key — the UI will fall back to the custom tile`,
    );
  } else if (bp.icon.startsWith("/") || bp.icon.split("/").includes("..")) {
    errors.push(`icon "${bp.icon}" must be a path relative to the repo root, with no "/" prefix and no ".." segments`);
  }

  if (!bp.website) {
    warnings.push(`no website — the detail sheet renders without its "Website" button`);
  }

  return { errors, warnings };
}

/**
 * Contract checks for an app document. Same division of labour as
 * checkContract: everything expressible in Zod lives in the schema, and this
 * covers what the schema cannot — the closed vocabularies this repo owns and
 * the couplings that fail silently rather than loudly.
 *
 * `recommendedCount` is the whole catalog's count, passed in because the cap is
 * a property of the SET, not of any one document; validate.ts reports it once
 * against the last file rather than blaming an arbitrary app.
 */
export function checkAppContract(app: VMApp, filename: string): ContractResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const stem = filename.replace(/\.json$/, "");
  if (app.id !== stem) {
    warnings.push(`id "${app.id}" differs from the filename stem "${stem}" — allowed, but keeping them equal is the convention`);
  }

  if (!app.category) {
    warnings.push(`no category — the picker groups this app under "Other"`);
  } else if (!KNOWN_APP_CATEGORIES.has(app.category)) {
    errors.push(
      `unknown category "${app.category}" — allowed values: ${[...KNOWN_APP_CATEGORIES].join(", ")} (extend KNOWN_APP_CATEGORIES deliberately when adding one)`,
    );
  }

  // Deliberately NOT warned on: a single-runtime app. Nine of the starter set
  // are one-runtime by nature (7-Zip and PowerToys are Windows software;
  // FileZilla was pulled from winget), so flagging every one of them would put
  // a warning on a quarter of the catalog and teach reviewers to skim past the
  // warnings that mean something. The schema's "at least one target" rule is
  // the real gate.

  // A user-scope winget package cannot be installed by the stage's SYSTEM
  // scheduled task; it has to be deferred to a logon-context run. Flagged so
  // the cost of adding one is visible at review time rather than discovered as
  // a failed install on a user's machine.
  if (app.targets.winget?.scope === "user") {
    warnings.push(
      `winget package "${app.targets.winget.id}" is user-scope — it installs for the created account only, via the logon-context fallback rather than the SYSTEM stage`,
    );
  }

  if (app.targets.flatpak && app.targets.flatpak.remote !== "flathub") {
    warnings.push(
      `flatpak remote "${app.targets.flatpak.remote}" is not flathub — the guest stage only adds the Flathub remote, so this app installs nothing unless the blueprint's guest already has that remote`,
    );
  }

  if (app.sizeMb === undefined) {
    warnings.push(`no sizeMb — this app contributes nothing to the wizard's disk-size estimate`);
  }

  if (!app.website) {
    warnings.push(`no website — the picker renders without its "learn more" link`);
  }

  if (app.icon) {
    if (/^https?:\/\//.test(app.icon)) {
      warnings.push(
        `icon "${app.icon}" is an absolute URL — catalog files carry repo-relative paths so the icon is mirrored here and cannot rot upstream`,
      );
    } else if (!MIRRORED_ICON_FILE.test(app.icon)) {
      warnings.push(`icon "${app.icon}" has no image extension — the picker will fall back to a lettered tile`);
    } else if (app.icon.startsWith("/") || app.icon.split("/").includes("..")) {
      errors.push(`icon "${app.icon}" must be a path relative to the repo root, with no "/" prefix and no ".." segments`);
    }
  }

  return { errors, warnings };
}
