Pod::Spec.new do |s|
  s.name           = 'OxStorage'
  s.version        = '1.0.0'
  s.summary        = 'Private, non-backed-up storage location for the OX Agent Life Graph'
  s.description    = 'Creates the Life Graph directory and excludes it from iCloud and device backups.'
  s.author         = 'OX Agent'
  s.homepage       = 'https://github.com/conleonidou/ox-agent'
  s.license        = { type: 'Proprietary' }
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files   = '**/*.swift'
end
