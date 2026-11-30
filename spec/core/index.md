# Nub Stack Core

Nub Stack Core composes the five formally verified domain models—[Vault](../vault/), [Policy](../policy/), [Projection](../projection/), [Dispatch](../dispatch/), and [Sync](../sync/)—and owns the generated core adapters mirrored into `packages/core/gen/`.

## Story: Align vault spaces, postures, and platform targets across core subsystems

> As a Nub Stack integrator, I want canonical mappings between Vault spaces, Policy spaces, Dispatch postures, Projection capsules, and Sync device platforms so every package shares one verified vocabulary.

### Restricted spaces and Paranoid posture map strictly across Vault, Policy, and Dispatch

Every `VaultSpace` maps cleanly to its corresponding `PolicySpace`, preserving `Restricted` isolation. Every `VaultPosture` maps identically to its `DispatchPosture`, preserving `Paranoid` human-confirmation guarantees. External projection capsule kinds and multi-device sync platforms remain non-empty canonical enumerations.

```quint
import vault as V from "../vault"
import policy as P from "../policy"
import projection as Pr from "../projection"
import dispatch as D from "../dispatch"
import sync as S from "../sync"

pure def policySpaceOf(space: V::VaultSpace): P::PolicySpace =
  if (space == V::PersonalComms) P::SpacePersonalComms
  else if (space == V::Dev) P::SpaceDev
  else if (space == V::Files) P::SpaceFiles
  else if (space == V::Notes) P::SpaceNotes
  else P::SpaceRestricted

pure def dispatchPostureOf(posture: P::VaultPosture): D::DispatchPosture =
  if (posture == P::OpenVault) D::DispatchOpenVault
  else if (posture == P::Compartments) D::DispatchCompartments
  else D::DispatchParanoid

pure def projectionKindSupported(kind: Pr::CapsuleKind): bool =
  kind == Pr::MatchProfile or kind == Pr::Availability or kind == Pr::RedLines

pure def syncPlatformSupported(platform: S::DevicePlatform): bool =
  platform == S::MacDevice or
  platform == S::VpsDevice or
  platform == S::PiDevice or
  platform == S::LinuxDevice or
  platform == S::WindowsDevice or
  platform == S::PhoneDevice

pure def lawRestrictedSpaceMapsOnlyToRestricted(space: V::VaultSpace): bool =
  (policySpaceOf(space) == P::SpaceRestricted) iff (space == V::Restricted)

pure def lawParanoidPostureMapsOnlyToParanoid(posture: P::VaultPosture): bool =
  (dispatchPostureOf(posture) == D::DispatchParanoid) iff (posture == P::Paranoid)

pure def lawEveryProjectionKindIsSupported(kind: Pr::CapsuleKind): bool =
  projectionKindSupported(kind)

pure def lawEverySyncPlatformIsSupported(platform: S::DevicePlatform): bool =
  syncPlatformSupported(platform)
```
