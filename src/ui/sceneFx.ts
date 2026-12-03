import * as THREE from 'three'
import type { Fx } from './fx'

const lifetime = 1210
const depth = 960
const up = new THREE.Vector3(0, 1, 0)

function randomFor(seed: number) {
	return () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
		return seed / 4294967296
	}
}

function makeTexture(smoke: boolean) {
	const canvas = document.createElement('canvas')
	const n = 128
	canvas.width = canvas.height = n
	const ctx = canvas.getContext('2d')!
	const pixels = ctx.createImageData(n, n)
	for (let y = 0; y < n; y++) {
		for (let x = 0; x < n; x++) {
			const u = (x - n / 2) / (n / 2)
			const v = (y - n / 2) / (n / 2)
			const falloff = Math.max(0, 1 - Math.hypot(u, v))
			const cloud = 0.52 + 0.19 * Math.sin(11 * u + 3 * Math.sin(4 * v)) + 0.16 * Math.cos(13 * v + 6 * u) + 0.09 * Math.sin(31 * u - 24 * v)
			const alpha = smoke ? falloff ** 1.3 * cloud : falloff ** 3
			const i = (y * n + x) * 4
			pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 255
			pixels.data[i + 3] = alpha * 255
		}
	}
	ctx.putImageData(pixels, 0, 0)
	return new THREE.CanvasTexture(canvas)
}

const beamVertex = `
	varying vec2 vUV;
	varying vec3 vNormal;
	varying vec3 vView;
	void main() {
		vUV = uv;
		vNormal = normalize(normalMatrix * normal);
		vec4 view = modelViewMatrix * vec4(position, 1.0);
		vView = normalize(-view.xyz);
		gl_Position = projectionMatrix * view;
	}
`
const beamFragment = `
	uniform vec3 tint;
	uniform float opacity;
	uniform float age;
	varying vec2 vUV;
	varying vec3 vNormal;
	varying vec3 vView;
	void main() {
		float center = pow(max(0.0, dot(normalize(vNormal), normalize(vView))), 6.0);
		float twist = sin(vUV.x * 31.416 + vUV.y * 33.0 - age * 27.0);
		float filaments = pow(0.5 + 0.5 * twist, 7.0);
		float flow = 0.67 + 0.33 * sin(vUV.y * 43.0 - age * 49.0 + twist);
		float ends = smoothstep(0.0, 0.09, vUV.y) * smoothstep(0.0, 0.05, 1.0 - vUV.y);
		gl_FragColor = vec4(mix(tint, vec3(1.0, .94, .83), center * .86), opacity * ends * (center * .74 + filaments * flow * .35));
		#include <colorspace_fragment>
	}
`

function makeAssets() {
	const shard = new THREE.IcosahedronGeometry(1, 0)
	const sliver = new THREE.TetrahedronGeometry(1, 0)
	const tube = new THREE.CylinderGeometry(0.7, 1, 1, 16, 1, true)
	const smoke = makeTexture(true)
	const halo = makeTexture(false)
	return { shard, sliver, tube, smoke, halo }
}

function makeBurst(fx: Fx, assets: ReturnType<typeof makeAssets>, width: number, height: number) {
	const random = randomFor(fx.seed)
	const scale = THREE.MathUtils.clamp(Math.max(fx.w, fx.h), 40, 156) * (fx.big ? 1 : 0.68)
	const group = new THREE.Group()
	group.position.set(fx.x - width / 2, height / 2 - fx.y, 0)
	const tint = new THREE.Color(fx.color === '#111111' ? '#886ca8' : fx.color)
	const impact = fx.kind === 'slam' || fx.kind === 'shield'
	const beam = fx.kind === 'beam' || fx.kind === 'lightning'
	const electrical = fx.kind === 'lightning'
	const ember = fx.kind === 'fire' || fx.kind === 'sparks'
	const smokeOnly = fx.kind === 'smoke' || fx.kind === 'symbiote'
	const magic = fx.kind === 'sigil' || fx.kind === 'rings'
	const materials: THREE.Material[] = []

	const dust = Array.from({ length: impact ? 12 : 8 }, (_, index) => {
		const angle = (index + random()) * 2.4
		const color = impact ? new THREE.Color('#9f826b') : smokeOnly ? new THREE.Color('#4d425f') : tint.clone().lerp(new THREE.Color('#393137'), 0.58)
		const material = new THREE.SpriteMaterial({ map: assets.smoke, color, transparent: true, opacity: 0, depthWrite: false, rotation: random() * 6 })
		materials.push(material)
		const sprite = new THREE.Sprite(material)
		group.add(sprite)
		return { sprite, angle, drift: 0.35 + random() * 0.95, size: 0.38 + random() * 0.61, height: random(), delay: random() * 0.15 }
	})

	const fragments = Array.from({ length: smokeOnly ? 8 : impact ? 30 : 24 }, (_, index) => {
		const angle = (index + random()) * 2.4
		const rock = impact && index < 20
		const color = rock ? new THREE.Color().setHSL(0.075, 0.16 + random() * 0.18, 0.16 + random() * 0.23) : tint.clone().lerp(new THREE.Color('#ffcf97'), 0.22 + random() * 0.49)
		const material = new THREE.MeshStandardMaterial({
			color, roughness: rock ? 0.96 : 0.32, metalness: rock ? 0.02 : 0.24, flatShading: true,
			emissive: color, emissiveIntensity: rock ? 0.025 : 1.5, transparent: true,
		})
		materials.push(material)
		const mesh = new THREE.Mesh(rock ? assets.shard : assets.sliver, material)
		const size = (0.014 + random() ** 2 * (rock ? 0.105 : 0.026)) * scale
		mesh.scale.set(size, size * (rock ? 0.72 : 2.1), size * 0.8)
		mesh.rotation.set(random() * 6, random() * 6, angle)
		group.add(mesh)
		return { mesh, angle, rock, speed: scale * (0.4 + random() * 1.7), lift: 0.3 + random() * 0.6, depth: random() * 1.5 - 0.38, life: 0.47 + random() * 0.53, spin: 2 + random() * 10 }
	})

	const flareMaterial = new THREE.SpriteMaterial({ map: assets.halo, color: tint, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
	materials.push(flareMaterial)
	const flare = new THREE.Sprite(flareMaterial)
	flare.position.z = 4
	group.add(flare)

	const plasma = beam ? new THREE.Mesh(assets.tube, new THREE.ShaderMaterial({
		uniforms: { tint: { value: tint }, opacity: { value: 0 }, age: { value: 0 } },
		vertexShader: beamVertex, fragmentShader: beamFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
	})) : null
	const source = new THREE.Vector3((fx.fx ?? fx.x - scale * 0.25) - fx.x, fx.y - (fx.fy ?? -12), -14)
	const end = new THREE.Vector3()
	const displacement = new THREE.Vector3()
	if (plasma) {
		materials.push(plasma.material)
		group.add(plasma)
	}

	const contact = impact ? new THREE.Sprite(new THREE.SpriteMaterial({
		map: assets.halo, color: '#21150e', transparent: true, depthWrite: false,
	})) : null
	if (contact) {
		materials.push(contact.material)
		contact.position.set(0, -scale * 0.22, -36)
		group.add(contact)
	}

	function draw(t: number) {
		const arrival = beam ? 0.13 : 0
		const after = Math.max(0, (t - arrival) / (1 - arrival))
		const travel = 1 - (1 - after) ** 2
		if (contact) {
			contact.scale.set(scale * (1.1 + 1.5 * travel), scale * (0.31 + 0.39 * travel), 1)
			contact.material.opacity = (1 - after) ** 1.6 * 0.87
		}
		if (plasma) {
			const reach = Math.min(1, t / arrival)
			end.copy(source).multiplyScalar(1 - reach)
			displacement.copy(end).sub(source)
			const length = displacement.length()
			plasma.visible = length > 1 && t < 0.59
			if (plasma.visible) {
				plasma.position.copy(source).lerp(end, 0.5)
				plasma.quaternion.setFromUnitVectors(up, displacement.normalize())
				const radius = scale * (electrical ? 0.053 : 0.112) * (0.8 + 0.2 * Math.cos(t * 65))
				plasma.scale.set(radius, length, radius)
				plasma.material.uniforms.opacity.value = (1 - Math.max(0, (t - arrival - 0.08) / (0.59 - arrival - 0.08))) ** 1.3
				plasma.material.uniforms.age.value = t
			}
		}

		flare.scale.setScalar(scale * (0.6 + travel * 1.5))
		flareMaterial.opacity = t < arrival ? 0 : (1 - after) ** 5 * (impact ? 0.42 : 0.86)
		for (const { sprite, angle, drift, size, height, delay } of dust) {
			const age = Math.max(0, (after - delay) / (1 - delay))
			const spread = (1 - (1 - age) ** 2) * drift * scale
			sprite.position.set(Math.cos(angle) * spread, Math.sin(angle) * spread * 0.4 + height * age * scale * (ember || smokeOnly ? 0.7 : 0.23), -17 + spread * Math.sin(angle) * 0.6)
			sprite.scale.setScalar(scale * size * (0.52 + age * 1.94))
			sprite.material.opacity = Math.min(1, age * 10) * (1 - age) ** 1.2 * (impact || smokeOnly ? 0.85 : 0.58)
		}
		for (const { mesh, angle, rock, speed, lift, depth: z, life, spin } of fragments) {
			const age = after / life
			mesh.visible = t >= arrival && age < 1
			if (!mesh.visible) continue
			const drift = (1 - (1 - age) ** 1.65) * speed
			const orbit = angle + (magic ? age * 2.7 : 0)
			const arc = scale * (rock ? 2.2 * age * (1 - age) : (ember ? 0.72 : 0.14) * age) * lift
			mesh.position.set(Math.cos(orbit) * drift, Math.sin(orbit) * drift * (impact ? 0.37 : 0.68) + arc, z * drift)
			mesh.rotation.set(age * spin, angle + age * spin * 0.8, orbit + age * spin * 0.35)
			mesh.material.opacity = Math.min(1, (1 - age) * 4)
			if (!rock) mesh.material.emissiveIntensity = 1.7 * (1 - age)
		}
	}
	return { group, draw, dispose: () => materials.forEach((material) => material.dispose()) }
}

export function createSceneFx(host: HTMLElement) {
	const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
	renderer.setClearColor(0, 0)
	renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
	const canvas = renderer.domElement
	const scene = new THREE.Scene()
	const camera = new THREE.PerspectiveCamera(45, 1, 1, 3600)
	camera.position.z = depth
	const key = new THREE.DirectionalLight('#ffe3bd', 3.1)
	key.position.set(-4, 6, 7)
	const rim = new THREE.DirectionalLight('#96bbff', 1.75)
	rim.position.set(4, -3, -2)
	scene.add(key, rim, new THREE.HemisphereLight('#c9d7fa', '#4c3026', 1.15))
	const assets = makeAssets()
	const active = new Map<string, ReturnType<typeof makeBurst> & { start: number }>()
	const seen = new Set<string>()
	let frame = 0
	let lost = false
	let width = 0
	let height = 0

	function remove(id: string) {
		const burst = active.get(id)
		if (!burst) return
		scene.remove(burst.group)
		burst.dispose()
		active.delete(id)
	}

	function tick(now: number) {
		frame = 0
		for (const [id, burst] of active) {
			const age = (now - burst.start) / lifetime
			if (age >= 1) remove(id)
			else burst.draw(Math.max(0, age))
		}
		renderer.render(scene, camera)
		if (active.size) frame = requestAnimationFrame(tick)
	}

	function resize() {
		const previousWidth = width
		const previousHeight = height
		width = window.innerWidth
		height = window.innerHeight
		for (const { group } of active.values()) {
			group.position.x += (previousWidth - width) / 2
			group.position.y += (height - previousHeight) / 2
		}
		camera.aspect = width / height
		camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(height / (2 * depth)))
		camera.updateProjectionMatrix()
		renderer.setSize(width, height)
		if (!lost) renderer.render(scene, camera)
	}

	function loseContext() {
		lost = true
		cancelAnimationFrame(frame)
		for (const id of active.keys()) remove(id)
		canvas.hidden = true
	}

	resize()
	canvas.className = 'fx-scene-ready'
	host.append(canvas)
	window.addEventListener('resize', resize)
	canvas.addEventListener('webglcontextlost', loseContext)
	return {
		sync(items: readonly Fx[]) {
			if (lost) return
			const current = new Set(items.map((item) => item.key))
			for (const id of seen) {
				if (current.has(id)) continue
				remove(id)
				seen.delete(id)
			}
			for (const fx of items) {
				if (seen.has(fx.key)) continue
				seen.add(fx.key)
				const limit = width < 600 ? 3 : 5
				if (active.size >= limit) remove(active.keys().next().value!)
				const burst = makeBurst(fx, assets, width, height)
				scene.add(burst.group)
				active.set(fx.key, { ...burst, start: performance.now() })
			}
			if (frame || active.size) {
				cancelAnimationFrame(frame)
				frame = requestAnimationFrame(tick)
			}
		},
		destroy() {
			cancelAnimationFrame(frame)
			window.removeEventListener('resize', resize)
			canvas.removeEventListener('webglcontextlost', loseContext)
			for (const id of active.keys()) remove(id)
			for (const asset of Object.values(assets)) asset.dispose()
			renderer.dispose()
			renderer.forceContextLoss()
			canvas.remove()
		},
	}
}
