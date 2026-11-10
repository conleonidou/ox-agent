import ExpoModulesCore
import MapKit

extension MKMapView {
  /**
   An Apple map that asks for map tiles and nothing else (docs/places-map-design.md, decisions G4
   and G7): no points of interest, no traffic, no user location, compass, pitch or rotation. The
   home map and the pin picker are both made here, so neither can ask for more than the other.
   */
  fileprivate static func oxTilesOnly(frame: CGRect) -> MKMapView {
    let map = MKMapView(frame: frame)
    let configuration = MKStandardMapConfiguration(elevationStyle: .flat, emphasisStyle: .muted)
    configuration.pointOfInterestFilter = .excludingAll
    configuration.showsTraffic = false
    map.preferredConfiguration = configuration
    map.showsUserLocation = false
    map.isPitchEnabled = false
    map.isRotateEnabled = false
    map.showsCompass = false
    return map
  }

  /**
   MapKit places the Apple Maps logo (bottom leading) and the Legal link (bottom trailing) inside the
   map's layout margins. HIG Maps: 7 pt at the sides and 10 pt above and below. The card's rounded
   corners would clip them, so the side margins also clear the corner: past `cornerRadius` from the
   side the bottom edge is straight (a continuous corner bends a little further, but by well under a
   point at that distance), and the 10 pt above the bottom keeps the attribution clear of it. The
   margins are the same on opposite sides, so the map's centre stays the view's centre.
   */
  fileprivate func oxAttributionMargins(cornerRadius: CGFloat) {
    insetsLayoutMarginsFromSafeArea = false
    let side = cornerRadius + 7
    directionalLayoutMargins = NSDirectionalEdgeInsets(top: 10, leading: side, bottom: 10, trailing: side)
  }
}

/** One place to pin: its merchant ID, name, position in degrees × 10⁴, and whether it is approximate. */
struct MapPin: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var latE4: Int = 0
  @Field var lonE4: Int = 0
  @Field var approximate: Bool = false
}

/**
 A key place drawn as a ring (docs/places-map-design.md, section 3; key places decision of
 6 November 2026): its KeyPlace ID, centre in degrees × 10⁴, radius in metres and name. Drawn here
 from local values; nothing is requested for it.
 */
struct MapRing: Record {
  @Field var id: String = ""
  @Field var latE4: Int = 0
  @Field var lonE4: Int = 0
  @Field var radiusM: Double = 0
  @Field var label: String = ""
}

/** A ring's name, placed at its top edge; tapping it opens the key place. */
private final class RingLabelAnnotation: NSObject, MKAnnotation {
  let id: String
  let title: String?
  let coordinate: CLLocationCoordinate2D

  init(_ ring: MapRing) {
    id = ring.id
    title = ring.label
    // About 111,320 m per degree of latitude; the label sits just inside the top of the ring.
    coordinate = CLLocationCoordinate2D(
      latitude: Double(ring.latE4) / 1e4 + ring.radiusM / 111_320, longitude: Double(ring.lonE4) / 1e4)
  }
}

private final class RingLabelView: MKAnnotationView {
  private let label = UILabel()

  override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
    super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
    label.font = .preferredFont(forTextStyle: .caption1)
    label.adjustsFontForContentSizeCategory = true
    label.textColor = .secondaryLabel
    addSubview(label)
    canShowCallout = false
    collisionMode = .rectangle
    displayPriority = .defaultHigh
    accessibilityTraits = .button
    accessibilityHint = "Opens this key place"
  }

  required init?(coder: NSCoder) { nil }

  override var annotation: MKAnnotation? {
    didSet { configure() }
  }

  func configure() {
    label.text = annotation?.title ?? nil
    label.sizeToFit()
    frame.size = label.bounds.size
    label.frame = bounds
    accessibilityLabel = label.text
  }
}

private final class PlaceAnnotation: NSObject, MKAnnotation {
  let id: String
  let title: String?
  let approximate: Bool
  let coordinate: CLLocationCoordinate2D

  init(_ pin: MapPin) {
    id = pin.id
    title = pin.title
    approximate = pin.approximate
    coordinate = CLLocationCoordinate2D(latitude: Double(pin.latE4) / 1e4, longitude: Double(pin.lonE4) / 1e4)
  }
}

/**
 The home map (docs/places-map-design.md, section 3). Showing it makes iOS fetch Apple map tiles for
 the area on screen; nothing else is asked. The pins are drawn here from local positions and never
 sent: no search, no points of interest, no user location, no Look Around, no directions. The map
 itself is created only after an ALLOW from the map-display check and while "Show the map" is on,
 so no tile is requested before both.
 */
final class OxPlacesMapView: ExpoView, MKMapViewDelegate {
  let onPinPress = EventDispatcher()
  let onRingPress = EventDispatcher()
  private var map: MKMapView?
  private var pins: [MapPin] = []
  private var rings: [MapRing] = []
  private var allowed = false
  private var cornerRadius: CGFloat = 0

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
  }

  /** The card's corner radius as drawn by JavaScript (`radius.card` in places-map.tsx). */
  func setCornerRadius(_ radius: Double) {
    cornerRadius = CGFloat(max(0, radius))
    if let map { applyAttributionMargins(map) }
  }

  private func applyAttributionMargins(_ map: MKMapView) {
    map.oxAttributionMargins(cornerRadius: cornerRadius)
  }

  func setDecision(_ decision: [String: String]) {
    allowed = decision["kind"] == "ALLOW" && decision["reason"] == "ALLOWED"
    update()
  }

  func setPins(_ pins: [MapPin]) {
    self.pins = pins.filter { abs($0.latE4) <= 900_000 && abs($0.lonE4) <= 1_800_000 }
    update()
  }

  func setRings(_ rings: [MapRing]) {
    self.rings = rings.filter {
      abs($0.latE4) <= 900_000 && abs($0.lonE4) <= 1_800_000 && $0.radiusM.isFinite && $0.radiusM > 0 && $0.radiusM <= 5_000
    }
    update()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    map?.frame = bounds
  }

  private func update() {
    guard allowed, OxPlacesModule.mapEnabled, !pins.isEmpty else {
      // Removing the view stops every tile request.
      map?.removeFromSuperview()
      map = nil
      return
    }
    let map = self.map ?? makeMap()
    map.removeAnnotations(map.annotations)
    map.removeOverlays(map.overlays)
    for ring in rings {
      let circle = MKCircle(
        center: CLLocationCoordinate2D(latitude: Double(ring.latE4) / 1e4, longitude: Double(ring.lonE4) / 1e4),
        radius: ring.radiusM)
      map.addOverlay(circle, level: .aboveRoads)
    }
    map.addAnnotations(rings.map(RingLabelAnnotation.init))
    let annotations = pins.map(PlaceAnnotation.init)
    map.addAnnotations(annotations)
    if annotations.count == 1 {
      map.setRegion(MKCoordinateRegion(center: annotations[0].coordinate, latitudinalMeters: 800, longitudinalMeters: 800), animated: false)
    } else {
      map.showAnnotations(annotations, animated: false)
    }
  }

  private func makeMap() -> MKMapView {
    let map = MKMapView.oxTilesOnly(frame: bounds)
    map.delegate = self
    applyAttributionMargins(map)
    map.register(MKMarkerAnnotationView.self, forAnnotationViewWithReuseIdentifier: "place")
    map.register(RingLabelView.self, forAnnotationViewWithReuseIdentifier: "ring")
    addSubview(map)
    self.map = map
    return map
  }

  /** A subtle monochrome ring: a thin ink line over a faint fill, so the pins stay the focus. */
  func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
    guard let circle = overlay as? MKCircle else { return MKOverlayRenderer(overlay: overlay) }
    let renderer = MKCircleRenderer(circle: circle)
    renderer.strokeColor = UIColor.label.withAlphaComponent(0.35)
    renderer.fillColor = UIColor.label.withAlphaComponent(0.05)
    renderer.lineWidth = 1
    return renderer
  }

  func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
    if let ring = annotation as? RingLabelAnnotation {
      let view = mapView.dequeueReusableAnnotationView(withIdentifier: "ring", for: ring) as! RingLabelView
      view.annotation = ring
      return view
    }
    guard let place = annotation as? PlaceAnnotation else { return nil }
    let view = mapView.dequeueReusableAnnotationView(withIdentifier: "place", for: place) as! MKMarkerAnnotationView
    // Monochrome, as the rest of OX: ink marker, the place's initial in the background colour. An
    // approximate position (one visit) is grey, so it reads as less certain than an anchor.
    view.markerTintColor = place.approximate ? .systemGray : .label
    view.glyphTintColor = .systemBackground
    view.glyphText = place.title.flatMap { $0.first.map { String($0).uppercased() } }
    view.titleVisibility = .adaptive
    view.displayPriority = .required
    view.accessibilityValue = place.approximate ? "Approximate location" : nil
    view.accessibilityHint = "Opens this place"
    return view
  }

  func mapView(_ mapView: MKMapView, didSelect annotation: MKAnnotation) {
    if let ring = annotation as? RingLabelAnnotation {
      mapView.deselectAnnotation(annotation, animated: false)
      onRingPress(["id": ring.id])
      return
    }
    guard let place = annotation as? PlaceAnnotation else { return }
    mapView.deselectAnnotation(annotation, animated: false)
    onPinPress(["id": place.id])
  }
}

/**
 Where the pin picker opens, or moves to: its centre in degrees × 10⁴ and the width of the area
 shown, in metres. `seq` is a counter JavaScript raises to move the map to the same place again,
 as when the person picks the same search result twice (decision G8).
 */
struct PickerStart: Record {
  @Field var latE4: Int = 0
  @Field var lonE4: Int = 0
  @Field var spanM: Double = 500
  @Field var seq: Int = 0
}

/**
 The pin picker (docs/places-map-design.md, decision G7): the person moves the map under a marker
 fixed at its centre, and each time the map comes to rest the view reports the point under the
 marker, already rounded to 4 decimals. Like the home map it makes iOS fetch Apple map tiles for the
 area on screen and asks for nothing else: no points of interest, no user location, no geocoding,
 and no search of its own (the person's typed search, decision G8, is `searchPlaces` in
 OxPlacesModule, behind its own check; this view only moves to the point JavaScript gives it). The map is created only after an ALLOW from the same map-display check and while "Show
 the map" is on, so no tile is requested before both. The chosen point is never sent anywhere by
 this view; JavaScript stores it on the iPhone.
 */
final class OxPlacesPinPickerView: ExpoView, MKMapViewDelegate {
  let onCentreChange = EventDispatcher()
  private var map: MKMapView?
  private let marker = UIImageView(
    image: UIImage(systemName: "mappin", withConfiguration: UIImage.SymbolConfiguration(pointSize: 34, weight: .semibold)))
  /** The exact point reported, under the marker's tip. */
  private let point = UIView()
  private var start: PickerStart?
  /** The start the map was last centred on, so a re-render with the same start never moves it back. */
  private var applied: PickerStart?
  private var allowed = false
  private var cornerRadius: CGFloat = 0
  /** Whether the map has come to rest once; the marker doesn't lift while the map first opens. */
  private var rested = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    marker.tintColor = .label
    marker.contentMode = .bottom
    marker.isUserInteractionEnabled = false
    marker.isAccessibilityElement = false
    marker.isHidden = true
    point.backgroundColor = UIColor.label.withAlphaComponent(0.35)
    point.layer.cornerRadius = 3
    point.isUserInteractionEnabled = false
    point.isHidden = true
    addSubview(point)
    addSubview(marker)
  }

  func setCornerRadius(_ radius: Double) {
    cornerRadius = CGFloat(max(0, radius))
    map?.oxAttributionMargins(cornerRadius: cornerRadius)
  }

  func setDecision(_ decision: [String: String]) {
    allowed = decision["kind"] == "ALLOW" && decision["reason"] == "ALLOWED"
    update()
  }

  func setStart(_ start: PickerStart) {
    let valid = abs(start.latE4) <= 900_000 && abs(start.lonE4) <= 1_800_000 && start.spanM.isFinite && start.spanM > 0
    self.start = valid ? start : nil
    update()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    map?.frame = bounds
    // The marker's tip, the bottom of the glyph, sits on the centre; the dot marks that exact point.
    let size = marker.intrinsicContentSize
    // Placed by bounds and centre, never by frame: the marker may be lifted (a transform) meanwhile.
    marker.bounds = CGRect(origin: .zero, size: size)
    marker.center = CGPoint(x: bounds.midX, y: bounds.midY - size.height / 2)
    point.frame = CGRect(x: bounds.midX - 3, y: bounds.midY - 3, width: 6, height: 6)
    centreOnStart()
  }

  private func update() {
    guard allowed, OxPlacesModule.mapEnabled, start != nil else {
      // Removing the view stops every tile request.
      map?.removeFromSuperview()
      map = nil
      applied = nil
      rested = false
      marker.transform = .identity
      marker.isHidden = true
      point.isHidden = true
      return
    }
    if map == nil {
      let map = MKMapView.oxTilesOnly(frame: bounds)
      map.delegate = self
      map.oxAttributionMargins(cornerRadius: cornerRadius)
      insertSubview(map, at: 0)
      self.map = map
    }
    marker.isHidden = false
    point.isHidden = false
    centreOnStart()
  }

  /** Centres the map on a new start once the view has a size; the same start again changes nothing. */
  private func centreOnStart() {
    guard let map, let start, !bounds.isEmpty else { return }
    if let applied, applied.latE4 == start.latE4, applied.lonE4 == start.lonE4, applied.spanM == start.spanM, applied.seq == start.seq { return }
    applied = start
    let span = min(max(start.spanM, 100), 200_000)
    let centre = CLLocationCoordinate2D(latitude: Double(start.latE4) / 1e4, longitude: Double(start.lonE4) / 1e4)
    map.setRegion(MKCoordinateRegion(center: centre, latitudinalMeters: span, longitudinalMeters: span), animated: false)
  }

  /** The map began to move: the marker lifts off it, as a pin picked up, until the map rests. */
  func mapView(_ mapView: MKMapView, regionWillChangeAnimated animated: Bool) {
    if rested { lift(true) }
  }

  /**
   Lifts the marker 10 pt while the map moves and settles it on the dot when the map rests. Driven
   by the map's own two events (began to move, came to rest), not by tracking the finger. Up is a
   short ease-out; down is a spring with a little bounce, so the pin reads as put down. With Reduce
   Motion on, the marker stays where it is.
   */
  private func lift(_ up: Bool) {
    let target = up ? CGAffineTransform(translationX: 0, y: -10) : .identity
    guard marker.transform != target else { return }
    if UIAccessibility.isReduceMotionEnabled {
      marker.transform = .identity
      return
    }
    if up {
      UIView.animate(withDuration: 0.16, delay: 0, options: [.curveEaseOut, .beginFromCurrentState, .allowUserInteraction]) {
        self.marker.transform = target
      }
    } else {
      UIView.animate(
        withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.6, initialSpringVelocity: 0,
        options: [.beginFromCurrentState, .allowUserInteraction]
      ) {
        self.marker.transform = .identity
      }
    }
  }

  /** The map came to rest: reports the point under the marker, rounded to 4 decimals (about 10 m), and the width shown. */
  func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
    rested = true
    lift(false)
    guard applied != nil, !bounds.isEmpty else { return }
    let centre = mapView.convert(CGPoint(x: bounds.midX, y: bounds.midY), toCoordinateFrom: self)
    guard CLLocationCoordinate2DIsValid(centre) else { return }
    // The width of the area shown, in whole metres: what a search of "this area" means (decision G8).
    let width = mapView.visibleMapRect.size.width / MKMapPointsPerMeterAtLatitude(centre.latitude)
    onCentreChange([
      "latE4": Int((centre.latitude * 1e4).rounded()),
      "lonE4": Int((centre.longitude * 1e4).rounded()),
      "spanM": width.isFinite && width > 0 ? Int(min(width, 50_000_000).rounded(.up)) : 0,
    ])
  }
}
