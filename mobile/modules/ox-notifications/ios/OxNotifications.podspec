Pod::Spec.new do |s|
  s.name           = 'OxNotifications'
  s.version        = '1.0.0'
  s.summary        = 'Local OX Agent notifications with an inline reply'
  s.description    = 'Posts the agent conversation as local notifications and hands typed replies to the app. No push, no network.'
  s.author         = 'OX Agent'
  s.homepage       = 'https://github.com/conleonidou/ox-agent'
  s.license        = { type: 'Proprietary' }
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files   = '**/*.swift'
end
