import { describe, expect, it } from 'vitest'
import { clampZoom, sliderToZoom, stepZoom, zoomToSlider } from './zoom'

describe('clampZoom', () => {
  it('keeps zoom within 50–200% and rounds to a whole percent', () => {
    expect(clampZoom(0.1)).toBe(0.5)
    expect(clampZoom(5)).toBe(2)
    expect(clampZoom(1.234)).toBe(1.23)
    expect(clampZoom(Number.NaN)).toBe(1)
  })
})

describe('stepZoom', () => {
  it('walks the stops', () => {
    expect(stepZoom(1, 1)).toBe(1.1)
    expect(stepZoom(1, -1)).toBe(0.9)
    expect(stepZoom(0.67, -1)).toBe(0.5)
  })

  it('goes from between stops to the nearest stop in that direction', () => {
    expect(stepZoom(1.03, 1)).toBe(1.1)
    expect(stepZoom(1.03, -1)).toBe(1)
  })

  it('stays put at the ends', () => {
    expect(stepZoom(2, 1)).toBe(2)
    expect(stepZoom(0.5, -1)).toBe(0.5)
  })
})

describe('slider mapping', () => {
  it('puts 100% in the middle and the limits at the ends', () => {
    expect(zoomToSlider(1)).toBe(0)
    expect(zoomToSlider(0.5)).toBe(-100)
    expect(zoomToSlider(2)).toBe(100)
    expect(sliderToZoom(0)).toBe(1)
    expect(sliderToZoom(-100)).toBe(0.5)
    expect(sliderToZoom(100)).toBe(2)
  })

  it('snaps to 5% steps', () => {
    expect(sliderToZoom(20)).toBe(1.15)
  })
})
