const WebSocket = require('ws')
const {
	InstanceBase,
	InstanceStatus,
} = require('@companion-module/base')
const UpgradeScripts = require('./upgrades')
const UpdateActions = require('./actions')
const UpdateFeedbacks = require('./feedbacks')

class ModuleInstance extends InstanceBase {
	constructor(internal) {
		super(internal)
		this.ws = null
		this.gpiState = {} // mapping of { safeDev: { number: boolean } }
	}

	async init(config) {
		this.config = config
		this.buildVariablesFromConfig()   // builds ALL variables

		// this.updateStatus(InstanceStatus.Ok)

		this.updateActions() // export actions
		this.updateFeedbacks() // export feedbacks

		this.initWebSocket()
	}
	// When module gets deleted
	async destroy() {
		this.log('debug', 'destroy')
	}

	async configUpdated(config) {
		this.config = config
		this.buildVariablesFromConfig()   // builds ALL variables

		this.updateActions() // export actions
		this.updateFeedbacks() // export feedbacks

		this.initWebSocket()
	}

	// Return config fields for web config
	getConfigFields() {
		return [
			{
				type: 'static-text',
				id: 'info',
				label: 'TFC Connection',
				value: 'Cluster & Device Configuration',
			},

			// Cluster URL
			{
				type: 'textinput',
				id: 'label',
				label: 'TFC cluster',
				default: 'xxxx.nepgroup.io',
				width: 8,
				required: true
			},

			// DEVICE 1
			{
				type: 'textinput',
				id: 'dev1_id',
				label: 'Device 1 ID',
				default: '',
				width: 8,
			},
			{
				type: 'number',
				id: 'dev1_gpi_count',
				label: 'Device 1 GPI Count',
				default: 0,
				min: 0,
				max: 64,
			},

			// DEVICE 2
			{
				type: 'textinput',
				id: 'dev2_id',
				label: 'Device 2 ID',
				default: '',
				width: 8,
			},
			{
				type: 'number',
				id: 'dev2_gpi_count',
				label: 'Device 2 GPI Count',
				default: 0,
				min: 0,
				max: 64,
			},

			// DEVICE 3
			{
				type: 'textinput',
				id: 'dev3_id',
				label: 'Device 3 ID',
				default: '',
				width: 8,
			},
			{
				type: 'number',
				id: 'dev3_gpi_count',
				label: 'Device 3 GPI Count',
				default: 0,
				min: 0,
				max: 64,
			},

			// DEVICE 4
			{
				type: 'textinput',
				id: 'dev4_id',
				label: 'Device 4 ID',
				default: '',
				width: 8,
			},
			{
				type: 'number',
				id: 'dev4_gpi_count',
				label: 'Device 4 GPI Count',
				default: 0,
				min: 0,
				max: 64,
			},
		]
	}

	// build variables
	buildVariablesFromConfig() {
		const defs = {}

		this.knownDevices = []

		for (let i = 1; i <= 4; i++) {
			const devId = this.config[`dev${i}_id`]?.trim()
			const gpiCount = Number(this.config[`dev${i}_gpi_count`] || 0)

			if (!devId || gpiCount <= 0) continue

			const deviceName = `dev${i}`

			this.knownDevices.push({
				devId,
				deviceName,
				gpiCount,
			})
			this.log('debug', `Known device: ${deviceName} (${devId}) with ${gpiCount} GPI(s)`)

			if (!this.gpiState[deviceName]) {
				this.gpiState[deviceName] = {}
			}

			for (let g = 1; g <= gpiCount; g++) {
				const variableId = `gpi_${deviceName}_${g}_state`

				defs[variableId] = {
					name: `Device ${i} GPI ${g} state`,
				}
			}
		}

		this.setVariableDefinitions(defs)

		const initialValues = {}

		for (const { deviceName, gpiCount } of this.knownDevices) {
			for (let g = 1; g <= gpiCount; g++) {
				const variableId = `gpi_${deviceName}_${g}_state`

				initialValues[variableId] =
					this.gpiState[deviceName][g] ?? false
			}
		}

		this.setVariableValues(initialValues)
	}

	initWebSocket() {
		// close existing socket
		if (this.ws) {
			this.ws.close()
			this.ws = null
		}

		if (!this.config.label) {
			this.log('warn', 'No TFC cluster label configured')
			return
		}

		const url = `wss://api.${this.config.label}/events/ws`
		this.log('info', `Connecting to ${url}`)

		try {
			this.ws = new WebSocket(url)

			this.ws.on('open', () => {
				this.log('info', 'WebSocket connected')
				this.updateStatus(InstanceStatus.Ok)
			})

			this.ws.on('message', (msg) => {
				this.handleWSMessage(msg)
			})

			this.ws.on('close', () => {
				this.log('warn', 'WebSocket closed')
				this.updateStatus(InstanceStatus.Disconnected)
			})

			this.ws.on('error', (err) => {
				this.log('error', `WebSocket error: ${err}`)
				this.updateStatus(InstanceStatus.UnknownError)
			})
		}
		catch (e) {
			this.log('error', `WS connection failed: ${e}`)
			this.updateStatus(InstanceStatus.UnknownError)
		}
	}

	handleWSMessage(raw) {
		this.log('debug', `WS >> ${raw}`)

		let data = null
		try {
			data = JSON.parse(raw)
		}
		catch (e) {
			// JSON parse failed → only "ping" is expected to be non-JSON
			if (raw == 'ping') {
				this.log('debug', 'Received ping')
				return
			}

			// Anything else non-JSON is unknown garbage
			this.log('debug', `Unknown NON-JSON message: ${raw}`)
			return
		}

		// CONNECTION INFO MESSAGE
		if (data.info && data.status === 'connected') {
			this.log('info', `Connected: ${data.message ?? ''}`)
			return
		}

		// GPIO TRIGGER EVENT
		if (data.type === 'gpio-trigger') {
			const attr = data.attributes || {}

			const event = {
				device_id: attr.device_id,
				number: Number(attr.number),
				state: attr.state,
				type: attr.type,
				timestamp: data.received_at,
			}

			// const safeDev = this.sanitizeId(event.device_id)

			// Validate device
			const devConfig = this.knownDevices.find(
				(device) => device.devId === event.device_id
			)

			if (!devConfig) {
				this.log('debug', `Ignoring GPI from unknown device ${event.device_id}`)
				return
			}

			if (
				event.number < 1 ||
				event.number > devConfig.gpiCount
			) {
				this.log('debug', `Ignoring invalid GPI ${event.number} for ${event.device_id}`)
				return
			}

			const { deviceName } = devConfig

			if (!this.gpiState[deviceName]) {
				this.gpiState[deviceName] = {}
			}

			const state = Boolean(event.state)

			this.gpiState[deviceName][event.number] = state

			const variableId =
				`gpi_${deviceName}_${event.number}_state`

			this.setVariableValues({
				[variableId]: state,
			})

			this.log('debug', `Updated GPI: ${deviceName} GPI ${event.number} = ${state}`)

			this.checkFeedbacks('gpio_trigger')
			return
		}

		this.log('debug', `Unhandled JSON message: ${raw}`)
	}

	updateActions() {
		UpdateActions(this)
	}

	updateFeedbacks() {
		UpdateFeedbacks(this)
	}

	updateVariableDefinitions() {
		UpdateVariableDefinitions(this)
	}
}

module.exports = ModuleInstance
module.exports.UpgradeScripts = UpgradeScripts
