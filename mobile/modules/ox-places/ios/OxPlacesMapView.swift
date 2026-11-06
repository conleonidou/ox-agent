import ExpoModulesCore
import MapKit

/** One place to pin: its merchant ID, name, position in degrees × 10⁴, and whether it is approximate. */
struct MapPin: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var latE4: Int = 0
  @Field var lonE4: Int = 0
  @Field var approximate: Bool = false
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
  private var map: MKMapView?
  private var pins: [MapPin] = []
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

  /**
   MapKit places the Apple Maps logo (bottom leading) and the Legal link (bottom trailing) inside the
   map's layout margins. HIG Maps: 7 pt at the sides and 10 pt above and below. The card's rounded
   corners would clip them, so the side margins also clear the corner: past `cornerRadius` from the
   side the bottom edge is straight (a continuous corner bends a little further, but by well under a
   point at that distance), and the 10 pt above the bottom keeps the attribution clear of it.
   */
  private func applyAttributionMargins(_ map: MKMapView) {
    map.insetsLayoutMarginsFromSafeArea = false
    let side = cornerRadius + 7
    map.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 10, leading: side, bottom: 10, trailing: side)
  }

  func setDecision(_ decision: [String: String]) {
    allowed = decision["kind"] == "ALLOW" && decision["reason"] == "ALLOWED"
    update()
  }

  func setPins(_ pins: [MapPin]) {
    self.pins = pins.filter { abs($0.latE4) <= 900_000 && abs($0.lonE4) <= 1_800_000 }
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
    let annotations = pins.map(PlaceAnnotation.init)
    map.addAnnotations(annotations)
    if annotations.count == 1 {
      map.setRegion(MKCoordinateRegion(center: annotations[0].coordinate, latitudinalMeters: 800, longitudinalMeters: 800), animated: false)
    } else {
      map.showAnnotations(annotations, animated: false)
    }
  }

  private func makeMap() -> MKMapView {
    let map = MKMapView(frame: bounds)
    let configuration = MKStandardMapConfiguration(elevationStyle: .flat, emphasisStyle: .muted)
    configuration.pointOfInterestFilter = .excludingAll
    configuration.showsTraffic = false
    map.preferredConfiguration = configuration
    map.showsUserLocation = false
    map.isPitchEnabled = false
    map.isRotateEnabled = false
    map.showsCompass = false
    map.delegate = self
    applyAttributionMargins(map)
    map.register(MKMarkerAnnotationView.self, forAnnotationViewWithReuseIdentifier: "place")
    addSubview(map)
    self.map = map
    return map
  }

  func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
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
    guard let place = annotation as? PlaceAnnotation else { return }
    mapView.deselectAnnotation(annotation, animated: false)
    onPinPress(["id": place.id])
  }
}
