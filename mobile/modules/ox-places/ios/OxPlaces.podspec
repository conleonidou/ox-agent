Pod::Spec.new do |s|
  s.name           = 'OxPlaces'
  s.version        = '1.0.0'
  s.summary        = 'Shops near a visit and the home map, from Apple Maps'
  s.description    = 'Sends one position and a radius to Apple Maps through MapKit and returns the nearby shops, and shows the home map of places. The only OX code allowed to use MapKit (docs/place-lookup-design.md).'
  s.author         = 'OX Agent'
  s.homepage       = 'https://github.com/conleonidou/ox-agent'
  s.license        = { type: 'Proprietary' }
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'MapKit'
  s.source_files   = '**/*.swift'
end
