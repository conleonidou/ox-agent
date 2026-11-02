Pod::Spec.new do |s|
  s.name           = 'OxLocation'
  s.version        = '1.0.0'
  s.summary        = 'Visit recording for OX on the iPhone'
  s.description    = 'Receives completed iOS visits, rounds their position and queues them for the app. No geocoding, no maps, no network.'
  s.author         = 'OX Agent'
  s.homepage       = 'https://github.com/conleonidou/ox-agent'
  s.license        = { type: 'Proprietary' }
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files   = '**/*.swift'
end
