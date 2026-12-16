module.exports = function (self) {
	self.setFeedbackDefinitions({
		gpio_trigger: {
			type: 'boolean',
			name: 'GPIO Trigger',
			description: 'Trigger based on device_id + GPIO number + state',

			options: [
				{
					type: 'textinput',
					label: 'Device ID',
					id: 'device_id',
					default: '',
					tooltip: 'Leave empty to match ANY device',
				},
				{
					type: 'textinput',
					label: 'GPIO Number',
					id: 'number',
					default: '1',
				},
				{
					type: 'dropdown',
					label: 'State',
					id: 'state',
					default: 'true',
					choices: [
						{ id: 'true', label: 'High (true)' },
						{ id: 'false', label: 'Low (false)' },
					],
				},
			],
			callback: (feedback) => {
				const devId = feedback.options.device_id
				const number = Number(feedback.options.number)
				const desiredState = (feedback.options.state === 'true')

				// lookup device
				const safeDev = self.sanitizeId(devId)

				if (!self.gpiState[safeDev]) {
					return false
				}

				// lookup current state, default to false
				const currentState = self.gpiState[safeDev][number] ?? false

				// match?
				return currentState === desiredState
			}
		},
	})
}

