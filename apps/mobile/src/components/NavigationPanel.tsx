import { useState } from "react";
import { Image, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RouteOption } from "../lib/types";
import type { NavigationSession } from "../hooks/useNavigationSession";
import { API_URL } from "../lib/api";
import { stepView, streetViewLink } from "../lib/navigation";
import { formatDistance } from "../lib/distance";
import { MAP_UI as UI } from "../lib/theme";

export function NavigationPanel({ route, session, restrictionsStale }: { route: RouteOption; session: NavigationSession; restrictionsStale?: boolean }) {
  const insets = useSafeAreaInsets();
  const { live, preview, setPreview, progress, message } = session;
  const [photo, setPhoto] = useState(false);
  const [photoError, setPhotoError] = useState(false);
  const index = live ? progress?.step ?? 0 : preview;
  const step = route.steps[index];
  const view = stepView(route,index);
  return <View style={styles.card}>
    <Text style={styles.heading}>{live ? "Live navigation" : "Route preview"} · Step {index+1}/{route.steps.length}</Text>
    <Text style={styles.instruction}>{step?.instruction}</Text>
    {live && progress && <Text style={styles.secondary}>{formatDistance(progress.toNext)} to next step · {formatDistance(progress.remaining)} remaining</Text>}
    {restrictionsStale && <Text style={styles.notice}>Closures could not be refreshed. This route may be out of date; follow posted signs.</Text>}
    {!!message && <Text style={styles.secondary} accessibilityLiveRegion="polite">{message}</Text>}
    {!live && <View style={{ flexDirection:"row", justifyContent:"space-between" }}>
      <Pressable accessibilityRole="button" accessibilityState={{disabled:index===0}} style={styles.stepButton} disabled={index===0} onPress={()=>setPreview(Math.max(0,index-1))}><Text style={[styles.link, index===0 && styles.disabled]}>Previous</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityState={{disabled:index>=route.steps.length-1}} style={styles.stepButton} disabled={index>=route.steps.length-1} onPress={()=>setPreview(Math.min(route.steps.length-1,index+1))}><Text style={[styles.link,index>=route.steps.length-1 && styles.disabled]}>Next step</Text></Pressable>
    </View>}
    {view.coordinate && <Pressable accessibilityRole="button" style={styles.button} onPress={()=>{setPhotoError(false);setPhoto(true);}}><Text style={styles.buttonText}>View step picture</Text></Pressable>}
    <Modal visible={photo} animationType="slide" onRequestClose={()=>setPhoto(false)}>
      <ScrollView style={{backgroundColor:UI.surface}} contentContainerStyle={{ padding:24,paddingTop:insets.top+24,paddingBottom:insets.bottom+24,flexGrow:1 }}>
        <Text style={styles.instruction}>{step?.instruction}</Text>
        <Text style={styles.secondary}>Nearby outdoor Street View · may differ from the path today</Text>
        {view.coordinate && !photoError && <Image accessibilityLabel="Nearby Google Street View" resizeMode="contain" style={{width:"100%",aspectRatio:2}} source={{uri:`${API_URL}/v1/street-view?lat=${view.coordinate[1]}&lon=${view.coordinate[0]}&heading=${view.heading}`}} onError={()=>setPhotoError(true)}/>}
        {photoError && <Text style={styles.notice}>Picture unavailable here or Street View is not configured.</Text>}
        <Text style={styles.secondary}>Google Maps</Text>
        {view.coordinate && <Pressable accessibilityRole="button" style={styles.button} onPress={()=>void Linking.openURL(streetViewLink(view.coordinate!,view.heading)).catch(()=>setPhotoError(true))}><Text style={styles.buttonText}>Open Street View in Google Maps</Text></Pressable>}
        <Pressable accessibilityRole="button" style={styles.button} onPress={()=>setPhoto(false)}><Text style={styles.buttonText}>Back to directions</Text></Pressable>
      </ScrollView>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  card: { marginTop: 14, padding: 16, backgroundColor: UI.card, borderRadius: 20 },
  heading: { color: UI.secondary, fontSize: 13, fontWeight: "600" },
  instruction: { color: UI.text, fontSize: 19, fontWeight: "600", marginVertical: 10, lineHeight: 26 },
  secondary: { color: UI.secondary, fontSize: 13, lineHeight: 19, marginBottom: 8 },
  notice: { color: UI.warning, fontSize: 13, lineHeight: 19, marginVertical: 8 },
  button: { minHeight: 48, justifyContent: "center", padding: 12, backgroundColor: UI.card, borderRadius: 13, marginVertical: 5 },
  buttonText: { color: UI.text, textAlign: "center", fontSize: 15, fontWeight: "600" },
  stepButton: { minHeight: 44, justifyContent: "center" },
  link: { color: UI.blue, fontSize: 15 },
  disabled: { opacity: 0.35 },
});
