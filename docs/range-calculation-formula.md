# Range & Energy Calculation Formula (Longitudinal EV Physics)

Documents the 4-component vehicle dynamics energy model powering City, Mixed, and Highway range
predictions in [`src/utils/RangeCalculator.ts`](../src/utils/RangeCalculator.ts).

## 1. Formula Overview

Every vehicle's energy consumption (Wh/km) at driving mode speed $v$ is decomposed into four
physical terms:

```
usableCapacityKWh       = batteryCapacityKWh × (usableCapacityRatio ?? 1.0)
baseMixedRangeKm        = officialRangeKm × standardFactor × customEfficiencyFactor
baseMixedTotalWhPerKm   = (usableCapacityKWh × 1000) / baseMixedRangeKm
mixedPropulsionWhPerKm  = max(50, baseMixedTotalWhPerKm − (350 / 80))

propulsionWhPerKm(v)    = mixedPropulsionWhPerKm × [ (1 − f_aero) × stopGo(mode) + f_aero × (v / 80)² ]
baseAuxWhPerKm(v)       = 350 / v          (0.35 kW BMS / ECUs / pumps / screens)
hvacWhPerKm(v)          = airConActive ? 1150 / v : 0   (1.15 kW Thailand tropical AC)

consumptionWhPerKm(v)   = propulsionWhPerKm(v) + baseAuxWhPerKm(v) + hvacWhPerKm(v)
totalRealWorldRangeKm   = (usableCapacityKWh × 1000) / consumptionWhPerKm(v)
```

## 2. Official Test Cycle Calibration (Mixed 80 km/h Baseline)

| Standard | Factor | Notes |
|---|---|---|
| **EPA** | `0.97` | Highway-inclusive US test cycle |
| **WLTP** | `0.89` | ~11% optimistic vs real Thai 80 km/h mixed driving |
| **NEDC** | `0.78` | Widely quoted in Thailand; ~22% optimistic |
| **CLTC** | `0.76` | Urban-heavy China test cycle; ~24% optimistic |

## 3. Body-Style Aerodynamic Drag Share (`f_aero` at 80 km/h)

Because aerodynamic drag grows with speed squared `(v / 80)²`, body shape materially differentiates
highway consumption at 110 km/h:

| Body Style | `f_aero` | Highway 110 km/h Propulsion Factor |
|---|---|---|
| **Sedan / Coupe** | `0.30` | `1.23×` (best highway retention) |
| **Hatchback / Crossover** | `0.34–0.35` | `1.27–1.28×` |
| **SUV** *(default)* | `0.38` | `1.31×` |
| **MPV / Pickup** | `0.43` | `1.36×` (tall/boxy frontal area) |

## 4. Mode Speeds & Auxiliary Loads

| Mode | Avg Speed | Stop-Go Factor | Base Aux (0.35 kW) | Tropical AC (1.15 kW) |
|---|---|---|---|---|
| **City** | `35 km/h` | `1.22` | `10.0 Wh/km` | `+32.9 Wh/km` |
| **Mixed** | `80 km/h` | `1.00` | `4.4 Wh/km` | `+14.4 Wh/km` |
| **Highway** | `110 km/h` | `0.95` | `3.2 Wh/km` | `+10.5 Wh/km` |
